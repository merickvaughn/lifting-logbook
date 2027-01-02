// ---------------------------------------------------------------------------
// API error contract (#1659)
// ---------------------------------------------------------------------------

/**
 * A 404 from the domain not-found filter: one code per kind of missing record, so a client can
 * tell which one it asked for without reading the message.
 */
export type NotFoundErrorCode =
  | 'program-not-found'
  | 'workout-not-found'
  | 'history-entry-not-found'
  | 'strength-goal-not-found'
  | 'custom-lift-not-found'
  | 'lift-modification-not-found'
  | 'barbell-complex-not-found'
  | 'saved-group-not-found'
  | 'proposed-addition-not-found'
  | 'program-day-group-not-found'
  | 'phase-stretch-not-found'
  | 'lift-alias-not-found'
  | 'focus-block-not-found'
  | 'macrocycle-not-found'
  | 'import-batch-not-found';

/** A 409: the request collided with stored data or another write, and nothing was written. */
export type ConflictErrorCode =
  | 'custom-lift-exists'
  | 'reserved-lift-name'
  | 'lift-modification-exists'
  | 'lift-override-exists'
  | 'lift-override-limit'
  | 'lift-occurrence-not-listed'
  | 'barbell-complex-exists'
  | 'saved-group-exists'
  | 'program-day-group-overlap'
  | 'phase-stretch-overlap'
  | 'phase-stretch-changed'
  | 'focus-block-exists'
  | 'focus-block-stale'
  | 'macrocycle-number-taken'
  | 'supplement-stale'
  | 'supplement-not-removed'
  | 'import-in-progress'
  | 'import-undo-refused'
  | 'macrocycle-busy'
  | 'macrocycle-moved'
  | 'macrocycle-not-current'
  | 'macrocycle-read-only'
  | 'length-plan-changed'
  | 'overwrite-counts-changed'
  | 'overwrite-undo-backup-gone'
  | 'overwrite-undo-later-overwrite'
  | 'counts-changed'
  | 'data-changed'
  | 'overwrite-backup'
  | 'idempotency-key-in-use'
  | 'workout-sets-collide'
  | 'workout-has-sets'
  | 'workout-move-incomplete'
  | 'lift-substitutions-changed';

/** A 422: an idempotency key was sent again with a different request (#1662). */
export type UnprocessableErrorCode = 'idempotency-key-reused';

/** A 400 the client can act on: the request was well-formed but refused. */
export type BadRequestErrorCode =
  | 'breakdown-mismatch'
  | 'continue-refused'
  | 'logged-past-end'
  | 'logged-past-end-no-room'
  | 'macrocycle-id-required'
  | 'workout-before-macrocycle'
  | 'one-own-modification'
  | 'program-reserved';

/** A 503: the request was rolled back and can be retried. */
export type UnavailableErrorCode = 'transaction-timeout' | 'overwrite-backup-failed';

/** A 429: the caller went over its rate limit; `Retry-After` says when to try again (ADR-054). */
export type RateLimitedErrorCode = 'rate-limited';

/**
 * Every `code` an API error body can carry, in kebab-case. Add a new code to the group for its
 * status, or start a group for a new status (a 429 gets its own), and the filters and the
 * clients branching on it type-check against the one list.
 *
 * The per-row codes of an import's `errors[]` are a separate list, {@link ImportErrorCode}, in
 * the same casing: they describe a row of the file, not the response.
 */
export type ApiErrorCode =
  | NotFoundErrorCode
  | ConflictErrorCode
  | BadRequestErrorCode
  | UnprocessableErrorCode
  | UnavailableErrorCode
  | RateLimitedErrorCode;

/**
 * The body of an API error response. The global exception filters send exactly this shape;
 * a coded `HttpException` sends it too, sometimes with extra fields (a `reason`, the counts it
 * compared) that its own response type names. `statusCode` and `error` follow Nest's default
 * error body, so a client reads every error the same way.
 */
export interface ApiErrorBody<C extends ApiErrorCode = ApiErrorCode> {
  statusCode: number;
  /** The status's reason phrase, such as `Not Found`. */
  error: string;
  /** For people: shown to the lifter or logged. Never branch on it; branch on `code`. */
  message: string;
  code: C;
}
