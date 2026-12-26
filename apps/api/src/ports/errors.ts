/**
 * Framework-agnostic errors raised by port adapters. Controllers (or an
 * exception filter) translate these to HTTP responses so that adapters stay
 * free of `@nestjs/common` imports and can be reused by non-HTTP callers
 * (queue workers, CLI tools, alternate transports).
 *
 * Each named error the global filters map carries its response's `code`, one of `ApiErrorCode` in
 * `@lifting-logbook/types` (#1659); the filters' types refuse an error without one. The
 * {@link RequestError} kinds at the end are the exception: a domain rule refusing a request,
 * whose code is optional (#1667).
 */

import type {
  BadRequestErrorCode,
  ConflictErrorCode,
  NotFoundErrorCode,
  UnavailableErrorCode,
} from '@lifting-logbook/types';
import {
  FOCUS_BLOCK_STALE_CODE,
  SUPPLEMENT_NOT_REMOVED_CODE,
  SUPPLEMENT_STALE_CODE,
} from '@lifting-logbook/types/values';

export class ProgramNotFoundError extends Error {
  readonly code = 'program-not-found';

  constructor(public readonly program: string) {
    super(`Program '${program}' not found`);
    this.name = 'ProgramNotFoundError';
  }
}

export class WorkoutNotFoundError extends Error {
  readonly code = 'workout-not-found';

  constructor(
    public readonly program: string,
    public readonly macrocycleNum: number,
    public readonly workoutNum: number,
  ) {
    super(
      `Workout ${workoutNum} for program '${program}' macrocycle ${macrocycleNum} not found`,
    );
    this.name = 'WorkoutNotFoundError';
  }
}

export class HistoryEntryNotFoundError extends Error {
  readonly code = 'history-entry-not-found';

  constructor(public readonly id: string) {
    super(`History entry '${id}' not found`);
    this.name = 'HistoryEntryNotFoundError';
  }
}

export class StrengthGoalNotFoundError extends Error {
  readonly code = 'strength-goal-not-found';

  constructor(public readonly lift: string) {
    super(`Strength goal for lift '${lift}' not found`);
    this.name = 'StrengthGoalNotFoundError';
  }
}

export class CustomLiftNotFoundError extends Error {
  readonly code = 'custom-lift-not-found';

  constructor(public readonly id: string) {
    super(`Custom lift '${id}' not found`);
    this.name = 'CustomLiftNotFoundError';
  }
}

/**
 * An add of a lift's later occurrence (#1109) whose occurrence is already stored: another add
 * of the lift saved first, so this one would overwrite it. The lifter retries from a fresh page.
 */
export class LiftOverrideConflictError extends Error {
  readonly code = 'lift-override-exists';

  constructor(public readonly lift: string) {
    super(`'${lift}' was added to this workout while saving; reload and try again`);
    this.name = 'LiftOverrideConflictError';
  }
}

/**
 * A replace or remove names a lift occurrence the workout doesn't list and has no logged sets for
 * (#1777): the page that sent it is out of date, so storing it would change nothing the lifter
 * sees and could later move or hide sets logged at that number.
 */
export class LiftOccurrenceNotListedError extends Error {
  readonly code = 'lift-occurrence-not-listed';

  constructor(public readonly lift: string) {
    super('That lift is no longer on this workout. Reload the page to see its lifts.');
    this.name = 'LiftOccurrenceNotListedError';
  }
}

/**
 * A swap or add would give a lift an occurrence above `MAX_LIFT_OCCURRENCE` (#1637): the workout's
 * overrides have used up the numbers its own lifts can take, so the change is refused rather than
 * stored at a number in the complexes' band, where the lift's sets would collide with a complex's.
 */
export class LiftOverrideLimitError extends Error {
  readonly code = 'lift-override-limit';

  constructor(public readonly lift: string) {
    // Said to the lifter (#1788), so it names no id and says what to do.
    super(
      'This workout has been changed too often to add or swap in that lift again. Remove a lift you added and haven’t logged sets for, then try again.',
    );
    this.name = 'LiftOverrideLimitError';
  }
}

/**
 * Another request with the same idempotency key was still running when the wait for it ran out
 * (#1662). Nothing was written; the client retries with the same key.
 */
export class IdempotencyKeyInUseError extends Error {
  readonly code = 'idempotency-key-in-use';

  constructor() {
    super('A request with this Idempotency-Key is still being processed; try again');
    this.name = 'IdempotencyKeyInUseError';
  }
}

export class CustomLiftConflictError extends Error {
  readonly code = 'custom-lift-exists';

  /** `archived`: the name is a deleted lift's, which creating a lift of that name brings back (#1293). */
  constructor(public readonly liftName: string, options: { archived?: boolean } = {}) {
    super(
      options.archived
        ? `A custom lift you deleted is named '${liftName}'. Add a lift with that name to bring it back`
        : `A custom lift named '${liftName}' already exists`,
    );
    this.name = 'CustomLiftConflictError';
  }
}

export class LiftModificationNotFoundError extends Error {
  readonly code = 'lift-modification-not-found';

  constructor(public readonly id: string) {
    super(`Lift modification '${id}' not found`);
    this.name = 'LiftModificationNotFoundError';
  }
}

export class LiftModificationConflictError extends Error {
  readonly code = 'lift-modification-exists';

  constructor(public readonly modificationName: string) {
    super(`This lift already has a modification named '${modificationName}'`);
    this.name = 'LiftModificationConflictError';
  }
}

export class BarbellComplexNotFoundError extends Error {
  readonly code = 'barbell-complex-not-found';

  constructor(public readonly id: string) {
    super(`Complex '${id}' not found`);
    this.name = 'BarbellComplexNotFoundError';
  }
}

export class BarbellComplexConflictError extends Error {
  readonly code = 'barbell-complex-exists';

  constructor(public readonly complexName: string) {
    super(`A complex named '${complexName}' already exists`);
    this.name = 'BarbellComplexConflictError';
  }
}

export class SavedGroupNotFoundError extends Error {
  readonly code = 'saved-group-not-found';

  constructor(public readonly id: string) {
    super(`Group '${id}' not found`);
    this.name = 'SavedGroupNotFoundError';
  }
}

/**
 * A saved superset or circuit's name is taken, by another saved group or by a complex: both are
 * listed together in Settings → Groups and picked by name (#1742).
 */
export class SavedGroupConflictError extends Error {
  readonly code = 'saved-group-exists';

  constructor(public readonly groupName: string) {
    super(`A superset or circuit named '${groupName}' already exists`);
    this.name = 'SavedGroupConflictError';
  }
}

export class ProposedAdditionNotFoundError extends Error {
  readonly code = 'proposed-addition-not-found';

  constructor(public readonly id: string) {
    super(`Proposed addition '${id}' not found`);
    this.name = 'ProposedAdditionNotFoundError';
  }
}

export class PhaseStretchNotFoundError extends Error {
  readonly code = 'phase-stretch-not-found';

  constructor(public readonly id: string) {
    super(`Phase stretch '${id}' not found`);
    this.name = 'PhaseStretchNotFoundError';
  }
}

/**
 * A diet or training phase stretch would share a date with another of the same setting (#1562).
 * The message names the stretch it runs into, so the lifter can see which one to change.
 */
export class PhaseStretchOverlapError extends Error {
  readonly code = 'phase-stretch-overlap';

  constructor(
    public readonly phase: string,
    public readonly startDate: string,
    public readonly endDate: string | null,
  ) {
    super(
      `This overlaps the ${phase} stretch from ${startDate}${endDate === null ? ', which has no end date' : ` to ${endDate}`}`,
    );
    this.name = 'PhaseStretchOverlapError';
  }
}

/** A change meant for a stretch's phase arrived after the stretch was given another one (#2478). */
export class PhaseStretchChangedError extends Error {
  readonly code = 'phase-stretch-changed';

  constructor(public readonly phase: string) {
    super(`This stretch is now a ${phase} phase`);
    this.name = 'PhaseStretchChangedError';
  }
}

export class ProgramDayGroupNotFoundError extends Error {
  readonly code = 'program-day-group-not-found';

  constructor(public readonly id: string) {
    super(`Program-day group '${id}' not found`);
    this.name = 'ProgramDayGroupNotFoundError';
  }
}

/**
 * A program-day group names a lift another group of the same program day already has (#1743): a
 * lift is in one group on a day, as it is one card in the logger.
 */
export class ProgramDayGroupOverlapError extends Error {
  readonly code = 'program-day-group-overlap';

  constructor(public readonly liftName: string) {
    super(`${liftName} is already in a group on this day`);
    this.name = 'ProgramDayGroupOverlapError';
  }
}

export class LiftAliasNotFoundError extends Error {
  readonly code = 'lift-alias-not-found';

  constructor(public readonly id: string) {
    super(`Lift alias '${id}' not found`);
    this.name = 'LiftAliasNotFoundError';
  }
}

export class FocusBlockNotFoundError extends Error {
  readonly code = 'focus-block-not-found';

  constructor(public readonly id: string) {
    super(`Focus block '${id}' not found`);
    this.name = 'FocusBlockNotFoundError';
  }
}

export class FocusBlockConflictError extends Error {
  readonly code = 'focus-block-exists';

  constructor(
    public readonly series: string,
    public readonly start: string,
  ) {
    super(`Focus block series '${series}' already has a focus block starting ${start}`);
    this.name = 'FocusBlockConflictError';
  }
}

/**
 * A focus block update named a `version` that isn't the block's current one: the block was
 * written after the client read it, and saving would overwrite that write (ADR-039,
 * Amendment 7). Nothing is written.
 */
export class FocusBlockStaleError extends Error {
  readonly code = FOCUS_BLOCK_STALE_CODE;

  constructor(
    public readonly id: string,
    public readonly sent: number,
    public readonly current: number,
  ) {
    super(`Focus block '${id}' changed since it was read: version ${sent} was sent, ${current} is stored`);
    this.name = 'FocusBlockStaleError';
  }
}

/**
 * A program already has a macrocycle with this number, usually one a concurrent request
 * created between this request's read and its insert (ADR-042), or a renumbering found a stored
 * row on a number it needed (#1199; `macrocycleNum` unknown). The request transaction rolls
 * back, so nothing is written.
 */
export class MacrocycleNumberConflictError extends Error {
  readonly code = 'macrocycle-number-taken';

  constructor(
    public readonly program: string,
    public readonly macrocycleNum?: number,
    /**
     * What blocked it, for logs and spans: the table, its number, the database error. `inserting`
     * marks new macrocycles that collided, rather than a renumbering.
     */
    public readonly detail?: { table?: string; heldNumber?: number; cause?: unknown; inserting?: boolean },
  ) {
    super(
      macrocycleNum !== undefined
        ? `Program '${program}' already has a macrocycle ${macrocycleNum}. Reload and try again.`
        : detail?.inserting
          ? `Program '${program}' already has a macrocycle on a number the new ones need. Reload and try again.`
          : `Program '${program}' couldn't be renumbered: a stored row already has a number it needs. Reload and try again.`,
    );
    this.name = 'MacrocycleNumberConflictError';
  }
}

// Distinct from CustomLiftConflictError: reusing that error's message for a
// name that case-insensitively shadows a built-in canonical alias asserted
// something false — no custom lift by that name exists — and made this
// endpoint's 409 mean two different things with no way to tell them apart
// from the response alone (issue #911 review, third pass).
export class ReservedLiftNameConflictError extends Error {
  readonly code = 'reserved-lift-name';

  // `builtInName` names the catalog lift to use instead, once every catalog name is refused (#1555).
  constructor(public readonly liftName: string, builtInName?: string) {
    super(
      `'${liftName}' is a reserved lift name and cannot be used for a custom lift` +
        (builtInName === undefined ? '' : `; use the built-in lift '${builtInName}'`),
    );
    this.name = 'ReservedLiftNameConflictError';
  }
}

/**
 * Another write to the supplement stack landed while this one was saving (#1374). Writes take a
 * per-user lock, so this is the backstop for a writer that doesn't, such as a migration or a
 * script; nothing is written (ADR-046).
 */
export class SupplementWriteConflictError extends Error {
  readonly code = SUPPLEMENT_STALE_CODE;

  constructor() {
    super('The supplement stack changed while saving; reload and try again');
    this.name = 'SupplementWriteConflictError';
  }
}

/**
 * Restoring a supplement item that isn't removed: it's in the stack, or folded into a mix,
 * which `mix` names along with whether the mix itself is removed (#1374).
 */
export class SupplementNotRemovedError extends Error {
  readonly code = SUPPLEMENT_NOT_REMOVED_CODE;

  constructor(
    public readonly itemId: string,
    public readonly mix?: { id: string; name: string; removed: boolean },
  ) {
    super(
      mix === undefined
        ? `Supplement item ${itemId} is in the stack, not removed`
        : mix.removed
          ? `Supplement item ${itemId} is part of the mix "${mix.name}", which is removed: restore the mix, then split it`
          : `Supplement item ${itemId} is part of the mix "${mix.name}": split the mix to bring it back`,
    );
    this.name = 'SupplementNotRemovedError';
  }
}

// ---------------------------------------------------------------------------
// Requests a domain rule refused (#1667)
// ---------------------------------------------------------------------------

/** The `code` each kind of {@link RequestError} may carry. */
interface RequestErrorCodes {
  invalid: BadRequestErrorCode;
  'not-found': NotFoundErrorCode;
  conflict: ConflictErrorCode;
  unavailable: UnavailableErrorCode;
}

/** What a {@link RequestError} says went wrong. `RequestErrorFilter` maps each kind to a status. */
export type RequestErrorKind = keyof RequestErrorCodes;

export interface RequestErrorOptions<K extends RequestErrorKind> {
  /** The response's `code`, for a refusal a client branches on. Without one the body has none. */
  code?: RequestErrorCodes[K];
  /** Fields the response body adds, such as a `reason` or the counts the request was checked against. */
  fields?: Readonly<Record<string, unknown>>;
  /** What failed underneath, for the log. Never sent. */
  cause?: unknown;
}

/**
 * A request a domain rule refused: a value out of range, a record that isn't there, a write that
 * collides with stored data, or one that couldn't finish. Utils and services throw these rather
 * than Nest's HTTP exceptions, so the rules don't depend on Nest and can move into
 * `packages/core`. `RequestErrorFilter` sends `{ statusCode, error, message }`, plus `code` and
 * `fields` when given: the body Nest's matching exception sent.
 */
export abstract class RequestError<K extends RequestErrorKind = RequestErrorKind> extends Error {
  abstract readonly kind: K;
  readonly code: RequestErrorCodes[K] | undefined;
  readonly fields: Readonly<Record<string, unknown>> | undefined;
  readonly cause: unknown;

  constructor(message: string, options: RequestErrorOptions<K> = {}) {
    super(message);
    // The concrete class's name, so a subclass such as `ContinueRefusedError` logs as itself.
    this.name = new.target.name;
    this.code = options.code;
    this.fields = options.fields;
    this.cause = options.cause;
  }
}

/** A request the rules refuse as it stands: a 400. */
export class InvalidRequestError extends RequestError<'invalid'> {
  readonly kind = 'invalid';
}

/** A request for a record that isn't there: a 404. */
export class RecordNotFoundError extends RequestError<'not-found'> {
  readonly kind = 'not-found';
}

/** A request that collides with stored data or another write, so nothing was written: a 409. */
export class RequestConflictError extends RequestError<'conflict'> {
  readonly kind = 'conflict';
}

/** A request that couldn't finish and can be retried: a 503. */
export class RequestUnavailableError extends RequestError<'unavailable'> {
  readonly kind = 'unavailable';
}

/** Each status a {@link GoogleSheetError} can send. */
export type GoogleSheetErrorStatus = 400 | 403 | 404 | 409 | 502 | 503;

/** The error names the Google Sheet link and sheet-mirror responses carry (#1432, #1443). */
export type GoogleSheetErrorName =
  | 'google-sheet-unconfigured'
  | 'google-sheet-google-error'
  | 'google-sheet-state-invalid'
  | 'google-sheet-scope-not-granted'
  | 'google-sheet-not-linked'
  | 'google-sheet-not-missing'
  | 'google-sheet-needs-relink'
  | 'google-sheet-missing'
  | 'sheet-mirror-failed'
  | 'sheet-mirror-lease-held'
  | 'sheet-mirror-enqueue-failed';

/**
 * A Google Sheet link or sheet-mirror request refused or failed (#1720). Unlike a
 * {@link RequestError}, its body names the error in `error` rather than a reason phrase, and it
 * can send a 403 or a 502: `{ statusCode, error, message }`, which Settings reads to show the
 * link's state and Cloud Tasks acts on by status. `GoogleSheetErrorFilter` sends it.
 */
export class GoogleSheetError extends Error {
  constructor(
    readonly status: GoogleSheetErrorStatus,
    readonly error: GoogleSheetErrorName,
    message: string,
  ) {
    super(message);
    this.name = 'GoogleSheetError';
  }
}
