import { ProgramDayGroup, ProgramDayGroupLift } from '@lifting-logbook/types';

export interface CreateProgramDayGroupInput {
  program: string;
  offset: number;
  lifts: ProgramDayGroupLift[];
}

/**
 * Per-user store of program-day groups (#1743). The owning userId is bound to the adapter at
 * construction time (via the repository factory), never passed per call, like the other per-user
 * repositories.
 */
export interface IProgramDayGroupRepository {
  /** This user's groups for `program`, every day, in the order they were made. */
  list(program: string): Promise<ProgramDayGroup[]>;

  create(input: CreateProgramDayGroupInput): Promise<ProgramDayGroup>;

  /**
   * Removes a group of `program`. A workout's `ungroup` override naming it is left, and names
   * nothing. Throws `ProgramDayGroupNotFoundError` for an id this user has no group of in `program`.
   */
  delete(program: string, id: string): Promise<void>;
}
