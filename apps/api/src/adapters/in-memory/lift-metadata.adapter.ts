import { ILiftMetadataRepository, LiftMetadata, LiftMetadataPatch } from '../../ports/ILiftMetadataRepository';

export class InMemoryLiftMetadataRepository implements ILiftMetadataRepository {
  private readonly store = new Map<string, LiftMetadata>();

  async getMetadata(lift: string): Promise<LiftMetadata | null> {
    return this.store.get(lift) ?? null;
  }

  async listMetadata(): Promise<LiftMetadata[]> {
    return [...this.store.values()];
  }

  /** No lock: this adapter runs no transactions, and dev and tests accept the race. */
  async lockSubstitutions(): Promise<void> {}

  // Mirrors PrismaLiftMetadataRepository: `undefined` leaves a field unchanged and `null`
  // clears a progression field.
  async upsertMetadata(lift: string, patch: LiftMetadataPatch): Promise<LiftMetadata> {
    const existing: LiftMetadata = this.store.get(lift) ?? {
      lift,
      muscleGroups: [],
      secondaryMuscleGroups: [],
      substitutions: [],
      foundational: false,
      progression: null,
      progressionIncrement: null,
      repsLow: null,
      repsHigh: null,
      demoUrl: null,
    };
    const updated: LiftMetadata = {
      lift,
      muscleGroups: patch.muscleGroups ?? existing.muscleGroups,
      secondaryMuscleGroups: patch.secondaryMuscleGroups ?? existing.secondaryMuscleGroups,
      substitutions: patch.substitutions ?? existing.substitutions,
      foundational: patch.foundational ?? existing.foundational,
      progression: patch.progression !== undefined ? patch.progression : existing.progression,
      progressionIncrement:
        patch.progressionIncrement !== undefined ? patch.progressionIncrement : existing.progressionIncrement,
      repsLow: patch.repsLow !== undefined ? patch.repsLow : existing.repsLow,
      repsHigh: patch.repsHigh !== undefined ? patch.repsHigh : existing.repsHigh,
      demoUrl: patch.demoUrl !== undefined ? patch.demoUrl : existing.demoUrl,
    };
    this.store.set(lift, updated);
    return updated;
  }

  async deleteMetadata(lift: string): Promise<void> {
    this.store.delete(lift);
  }
}
