import { PrismaClient } from '@prisma/client';
import { PrismaClientKnownRequestError } from '@prisma/client/runtime/library';
import {
  LiftOverride,
  IWorkoutLiftOverrideRepository,
  isLaterOccurrenceAdd,
  supersededActions,
} from '../../ports/IWorkoutLiftOverrideRepository';
import { LiftOverrideConflictError } from '../../ports/errors';
import { runBatch } from './prisma-tx.util';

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

  async deleteOverride(
    program: string,
    macrocycleNum: number,
    workoutNum: number,
    lift: string,
  ): Promise<void> {
    await this.prisma.workoutLiftOverride.deleteMany({
      where: { userId: this.userId, program, macrocycleNum, workoutNum, lift },
    });
  }
}
