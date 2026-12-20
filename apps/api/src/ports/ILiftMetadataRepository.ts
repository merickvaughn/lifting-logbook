import type { LiftProgressionType } from '@lifting-logbook/types';

export interface LiftMetadata {
  lift: string;
  muscleGroups: string[];
  /** Muscles a set counts ½ toward (#1017). Both lists empty means the built-in defaults. */
  secondaryMuscleGroups: string[];
  substitutions: string[];
  foundational: boolean;
  /** The lift's own progression (#1210). Null falls through to the lifter's default. */
  progression: LiftProgressionType | null;
  progressionIncrement: number | null;
  repsLow: number | null;
  repsHigh: number | null;
  /** The lifter's own how-to video link (#2293): an https URL, or null for the catalog's. */
  demoUrl: string | null;
}

/** An omitted field is left unchanged; `null` clears a progression field. */
export interface LiftMetadataPatch {
  muscleGroups?: string[];
  secondaryMuscleGroups?: string[];
  substitutions?: string[];
  foundational?: boolean;
  progression?: LiftProgressionType | null;
  progressionIncrement?: number | null;
  repsLow?: number | null;
  repsHigh?: number | null;
  demoUrl?: string | null;
}

export interface ILiftMetadataRepository {
  getMetadata(lift: string): Promise<LiftMetadata | null>;
  /**
   * Every metadata row the user has. `buildMuscleTargetResolver` must be built over all of
   * them, so legacy URL-encoded rows map onto their real names (#1017).
   */
  listMetadata(): Promise<LiftMetadata[]>;
  upsertMetadata(lift: string, patch: LiftMetadataPatch): Promise<LiftMetadata>;
  /** Deletes the row stored under exactly `lift`; a missing row is not an error. */
  deleteMetadata(lift: string): Promise<void>;
  /**
   * Takes the user's lock on their lifts' `substitutions` (#2536), held until the request's
   * transaction ends, so a save that checks the stored list first sees no write land between its
   * read and its own write. Every `substitutions` save takes it. Where there is no transaction (the
   * in-memory adapter) there is no lock, and that race is accepted.
   */
  lockSubstitutions(): Promise<void>;
}
