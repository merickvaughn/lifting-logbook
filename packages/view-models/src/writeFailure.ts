// What to tell the lifter about a failed write, shared by web and mobile (#3168).

/** The codes whose API message is written for the lifter, so the page shows it as is. */
const LIFTER_MESSAGE_CODES: ReadonlySet<string> = new Set([
  'import-in-progress',
  'macrocycle-id-required',
  'one-own-modification',
  'macrocycle-not-current',
  'macrocycle-not-found',
  // A length change that would leave logged workouts past the end, which say what to choose (#2726).
  'logged-past-end',
  'logged-past-end-no-room',
  'length-plan-changed',
  // A swap or remove sent from a page loaded before another change to the workout (#1777).
  'lift-occurrence-not-listed',
  // An add or swap past the lift occurrence cap, which says what to do (#1788).
  'lift-override-limit',
  // A write to imported history, which says to undo its import to correct it (#1996).
  'macrocycle-read-only',
  // A move into a workout that has sets, or of a workout before the macrocycle's start, which
  // says what to pick or change instead, and a move refused because not every set landed, which
  // says nothing moved (#2790).
  'workout-has-sets',
  'workout-before-macrocycle',
  'workout-move-incomplete',
]);

/**
 * The API's own message when `err` is an API refusal whose code's message is written for the
 * lifter (an import holding the lock, a macrocycle that is no longer current, a swap of a lift the
 * workout no longer lists, and the rest of {@link LIFTER_MESSAGE_CODES}); anything else is
 * `fallback`. `err` is read by shape (an `ApiClientError` has a `code` and a `message`), so this
 * module needs no API client.
 */
export function writeFailureMessage(err: unknown, fallback: string): string {
  if (typeof err !== 'object' || err === null) return fallback;
  const { code, message } = err as { code?: unknown; message?: unknown };
  return typeof code === 'string' && LIFTER_MESSAGE_CODES.has(code) && typeof message === 'string' && message !== ''
    ? message
    : fallback;
}

/**
 * The API's own message when it refused the request (a 4xx), which says why; undefined for any
 * other failure (offline, a timeout, a 5xx), whose text isn't written for the lifter. Read by
 * shape, like {@link writeFailureMessage}.
 */
export function refusalMessage(err: unknown): string | undefined {
  return isRefusal(err) && err instanceof Error && err.message !== '' ? err.message : undefined;
}

/** The HTTP status of a failed API call, read by shape; undefined when no answer came back. */
export function apiStatus(err: unknown): number | undefined {
  return err instanceof Error && 'status' in err && typeof err.status === 'number' ? err.status : undefined;
}

/** Whether the API refused the request (a 4xx), so it changed nothing, whatever its message says. */
export function isRefusal(err: unknown): boolean {
  const status = apiStatus(err);
  return status !== undefined && status >= 400 && status < 500;
}
