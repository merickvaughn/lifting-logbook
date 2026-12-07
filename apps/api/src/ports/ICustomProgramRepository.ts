import type { KnownProgram } from '@lifting-logbook/core';
import {
  CustomProgramResponse,
  CustomProgramSpecRow,
  CustomProgramSummaryResponse,
} from '@lifting-logbook/types';

export interface CreateCustomProgramInput {
  name: string;
  description?: string;
  baseTemplate?: string;
  /** The macrocycle's length in weeks; null or absent runs the block once. */
  lengthWeeks?: number | null;
  specs: CustomProgramSpecRow[];
}

export interface UpdateCustomProgramPatch {
  name?: string;
  description?: string;
  /** `null` clears the length; absent keeps it. */
  lengthWeeks?: number | null;
  /** Replaces every spec row; absent keeps them. */
  specs?: CustomProgramSpecRow[];
}

/**
 * Per-user store of custom programs and their spec rows (#1667). The owning userId is bound to the
 * adapter at construction time (via the repository factory), like the other per-user repositories.
 * Not found is `RecordNotFoundError`, and a length or spec the rules refuse is
 * `InvalidRequestError`.
 */
export interface ICustomProgramRepository {
  /** Every custom program of this user, newest first. */
  list(): Promise<CustomProgramSummaryResponse[]>;

  /**
   * Every custom program as `segmentLiftHistory` matches a file against it, in {@link list}'s
   * order, each named so a `Program` cell can name it (#1172, #1253).
   */
  listKnownPrograms(): Promise<KnownProgram[]>;

  get(id: string): Promise<CustomProgramResponse>;

  /** Whether this user has a custom program with this id. */
  exists(id: string): Promise<boolean>;

  /** Refuses a length shorter than the program's block (#1552). */
  create(input: CreateCustomProgramInput): Promise<CustomProgramResponse>;

  /**
   * Refuses a length shorter than the block (#1552). A spec row's progression, load and max
   * fields left out keep the stored row's values (#1210, #1526, #1527). The Prisma adapter also
   * refuses a change that would end the current macrocycle before a workout already logged or
   * skipped; the in-memory adapter doesn't check that.
   */
  update(id: string, patch: UpdateCustomProgramPatch): Promise<CustomProgramResponse>;

  delete(id: string): Promise<void>;
}
