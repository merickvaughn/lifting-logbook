import { PrismaClient } from '@prisma/client';
import { SpanStatusCode, trace } from '@opentelemetry/api';
import { isLiftProgressionType } from '@lifting-logbook/types/values';
import { ILiftMetadataRepository, LiftMetadata, LiftMetadataPatch } from '../../ports/ILiftMetadataRepository';

type LiftMetadataRow = {
  lift: string;
  muscleGroups: string[];
  secondaryMuscleGroups: string[] | null;
  substitutions: string[];
  foundational: boolean;
  progression: string | null;
  progressionIncrement: number | null;
  repsLow: number | null;
  repsHigh: number | null;
  demoUrl: string | null;
};

function toMetadata(row: LiftMetadataRow): LiftMetadata {
  return {
    lift: row.lift,
    muscleGroups: row.muscleGroups,
    // The column is nullable, as Prisma generates scalar lists, though nothing writes null.
    secondaryMuscleGroups: row.secondaryMuscleGroups ?? [],
    substitutions: row.substitutions,
    foundational: row.foundational,
    // An unknown stored value reads as unset, so the lifter's default applies (#1210).
    progression: isLiftProgressionType(row.progression) ? row.progression : null,
    progressionIncrement: row.progressionIncrement,
    repsLow: row.repsLow,
    repsHigh: row.repsHigh,
    demoUrl: row.demoUrl,
  };
}

/**
 * The seed of the substitutions lock's key, `hashtextextended(userId, 2536)`, so it's a different
 * lock from another feature's on the same user (see MACROCYCLE_LOCK_NAMESPACE). Arbitrary, but fixed.
 */
export const LIFT_SUBSTITUTIONS_LOCK_NAMESPACE = 2536;

const tracer = trace.getTracer('prisma-lift-metadata-repository');

export class PrismaLiftMetadataRepository implements ILiftMetadataRepository {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly userId: string,
  ) {}

  async getMetadata(lift: string): Promise<LiftMetadata | null> {
    const row = await this.prisma.liftMetadata.findUnique({
      where: { userId_lift: { userId: this.userId, lift } },
    });
    return row ? toMetadata(row) : null;
  }

  async listMetadata(): Promise<LiftMetadata[]> {
    const rows = await this.prisma.liftMetadata.findMany({ where: { userId: this.userId } });
    return rows.map(toMetadata);
  }

  async upsertMetadata(lift: string, patch: LiftMetadataPatch): Promise<LiftMetadata> {
    const update = {
      ...(patch.muscleGroups !== undefined ? { muscleGroups: patch.muscleGroups } : {}),
      ...(patch.secondaryMuscleGroups !== undefined
        ? { secondaryMuscleGroups: patch.secondaryMuscleGroups }
        : {}),
      ...(patch.substitutions !== undefined ? { substitutions: patch.substitutions } : {}),
      ...(patch.foundational !== undefined ? { foundational: patch.foundational } : {}),
      ...(patch.progression !== undefined ? { progression: patch.progression } : {}),
      ...(patch.progressionIncrement !== undefined ? { progressionIncrement: patch.progressionIncrement } : {}),
      ...(patch.repsLow !== undefined ? { repsLow: patch.repsLow } : {}),
      ...(patch.repsHigh !== undefined ? { repsHigh: patch.repsHigh } : {}),
      ...(patch.demoUrl !== undefined ? { demoUrl: patch.demoUrl } : {}),
    };
    const row = await this.prisma.liftMetadata.upsert({
      where: { userId_lift: { userId: this.userId, lift } },
      update,
      create: { userId: this.userId, lift, muscleGroups: [], substitutions: [], foundational: false, ...update },
    });
    return toMetadata(row);
  }

  // Raw SQL isn't traced (ADR-024), so the lock has a span of its own.
  async lockSubstitutions(): Promise<void> {
    await tracer.startActiveSpan('lift_metadata.lock_substitutions', async (span) => {
      try {
        // void doesn't deserialize, hence the cast to text.
        await this.prisma.$queryRaw`
          SELECT pg_advisory_xact_lock(hashtextextended(${this.userId}, ${LIFT_SUBSTITUTIONS_LOCK_NAMESPACE}))::text`;
      } catch (err) {
        span.setStatus({ code: SpanStatusCode.ERROR, message: err instanceof Error ? err.message : String(err) });
        throw err;
      } finally {
        span.end();
      }
    });
  }

  async deleteMetadata(lift: string): Promise<void> {
    await this.prisma.liftMetadata.deleteMany({ where: { userId: this.userId, lift } });
  }
}
