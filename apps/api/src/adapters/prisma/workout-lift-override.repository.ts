import { PrismaClient } from '@prisma/client';
import { PrismaClientKnownRequestError } from '@prisma/client/runtime/library';
import { SpanStatusCode, trace } from '@opentelemetry/api';
import {
  LiftOverride,
  IWorkoutLiftOverrideRepository,
  isLaterOccurrenceAdd,
  supersededActions,
} from '../../ports/IWorkoutLiftOverrideRepository';
import { LiftOverrideConflictError } from '../../ports/errors';
import { canStartTransaction, runBatch } from './prisma-tx.util';

/**
 * The seed of the override write lock's key, `hashtextextended(userId, 1637)`, so it's a different
 * lock from another feature's on the same user (see MACROCYCLE_LOCK_NAMESPACE). Arbitrary, but fixed.
 */
export const LIFT_OVERRIDE_LOCK_NAMESPACE = 1637;

const tracer = trace.getTracer('prisma-workout-lift-override-repository');

// mirrors WorkoutLiftOverride schema
function toLiftOverride(r: {
  lift: string;
  action: string;
  replacedBy: string | null;
  occurrence: number;
  replacedByOccurrence: number | null;
}): LiftOverride {
  return {
    lift: r.lift,
    action: r.action as LiftOverride['action'],
    ...(r.replacedBy !== null && { replacedBy: r.replacedBy }),
    ...(r.occurrence > 0 && { occurrence: r.occurrence }),
    ...(r.replacedByOccurrence !== null && { replacedByOccurrence: r.replacedByOccurrence }),
  };
}

export class PrismaWorkoutLiftOverrideRepository
  implements IWorkoutLiftOverrideRepository
{
  constructor(
    private readonly prisma: PrismaClient,
    private readonly userId: string,
  ) {}

  async getOverrides(
    program: string,
    macrocycleNum: number,
    workoutNum: number,
  ): Promise<LiftOverride[]> {
    const rows = await this.prisma.workoutLiftOverride.findMany({
      where: { userId: this.userId, program, macrocycleNum, workoutNum },
      // The order each override was last written, which the port promises:
      // upsertOverride re-creates a re-saved row, so `createdAt` is its last write.
      // Without an ORDER BY Postgres may return rows in index order (alphabetical
      // by `lift`), and a chain of swaps would resolve out of sequence.
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    return rows.map(toLiftOverride);
  }

  async getOverridesForMacrocycle(
    program: string,
    macrocycleNum: number,
  ): Promise<Map<number, LiftOverride[]>> {
    const rows = await this.prisma.workoutLiftOverride.findMany({
      where: { userId: this.userId, program, macrocycleNum },
      // Same order as getOverrides, within each workout.
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    const byWorkout = new Map<number, LiftOverride[]>();
    for (const r of rows) {
      const list = byWorkout.get(r.workoutNum);
      if (list) list.push(toLiftOverride(r));
      else byWorkout.set(r.workoutNum, [toLiftOverride(r)]);
    }
    return byWorkout;
  }

  async upsertOverride(
    program: string,
    macrocycleNum: number,
    workoutNum: number,
    override: LiftOverride,
  ): Promise<void> {
    // Delete-then-create rather than an in-place update, so a re-saved override
    // moves to the end of the order getOverrides returns. An update would keep
    // the row's original `createdAt`: a swap made again after being undone would
    // then be applied before the undo, and silently change nothing (#1014).
    // Only the override of the same lift, occurrence and kind goes: a replace keeps its add
    // (#1026), and an override of another occurrence of the lift stays (#1637).
    // An add of a later occurrence replaces only that occurrence's remove; if its add is already
    // stored, a racing add saved it first, and the unique key rejects this one rather than
    // overwriting it.
    const superseded = supersededActions(override);
    try {
      await runBatch(this.prisma, (db) => [
        db.workoutLiftOverride.deleteMany({
          where: {
            userId: this.userId,
            program,
            macrocycleNum,
            workoutNum,
            lift: override.lift,
            action: { in: superseded },
            occurrence: override.occurrence ?? 0,
          },
        }),
        db.workoutLiftOverride.create({
          data: {
            userId: this.userId,
            program,
            macrocycleNum,
            workoutNum,
            lift: override.lift,
            action: override.action,
            replacedBy: override.replacedBy ?? null,
            occurrence: override.occurrence ?? 0,
            replacedByOccurrence: override.replacedByOccurrence ?? null,
          },
        }),
      ]);
    } catch (e) {
      if (isLaterOccurrenceAdd(override) && e instanceof PrismaClientKnownRequestError && e.code === 'P2002') {
        throw new LiftOverrideConflictError(override.lift);
      }
      throw e;
    }
  }

  /**
   * A transaction-scoped advisory lock, so it's held until the request's RLS transaction ends and
   * released however that ends. Raw SQL emits no span of its own (ADR-024), hence the manual one.
   * With the base client, outside a request, the statement is its own transaction and the lock is
   * released at once: only the request path, where every write runs, needs it.
   */
  async lockOverrides(): Promise<void> {
    await tracer.startActiveSpan('workout_lift_override.lock', async (span) => {
      try {
        span.setAttribute('lock.in_transaction', !canStartTransaction(this.prisma));
        // void doesn't deserialize, hence the cast to text.
        await this.prisma.$queryRaw`
          SELECT pg_advisory_xact_lock(hashtextextended(${this.userId}, ${LIFT_OVERRIDE_LOCK_NAMESPACE}))::text`;
      } catch (err) {
        span.setStatus({ code: SpanStatusCode.ERROR, message: err instanceof Error ? err.message : String(err) });
        throw err;
      } finally {
        span.end();
      }
    });
  }

  async restoreOccurrence(
    program: string,
    macrocycleNum: number,
    workoutNum: number,
    lift: string,
    occurrence: number,
  ): Promise<void> {
    await this.prisma.workoutLiftOverride.deleteMany({
      where: { userId: this.userId, program, macrocycleNum, workoutNum, lift, action: 'remove', occurrence },
    });
  }

  async dropOverrides(
    program: string,
    macrocycleNum: number,
    workoutNum: number,
    rows: readonly LiftOverride[],
  ): Promise<void> {
    if (rows.length === 0) return;
    await this.prisma.workoutLiftOverride.deleteMany({
      where: {
        userId: this.userId,
        program,
        macrocycleNum,
        workoutNum,
        OR: rows.map((o) => ({ lift: o.lift, action: o.action, occurrence: o.occurrence ?? 0 })),
      },
    });
  }

  async deleteOverridesForWorkouts(program: string, macrocycleNum: number, workoutNums: readonly number[]): Promise<void> {
    if (workoutNums.length === 0) return;
    await this.prisma.workoutLiftOverride.deleteMany({
      where: { userId: this.userId, program, macrocycleNum, workoutNum: { in: [...workoutNums] } },
    });
  }

  async deleteOverride(
    program: string,
    macrocycleNum: number,
    workoutNum: number,
    lift: string,
    occurrence: number,
  ): Promise<void> {
    await this.prisma.workoutLiftOverride.deleteMany({
      where: { userId: this.userId, program, macrocycleNum, workoutNum, lift, occurrence },
    });
  }
}
