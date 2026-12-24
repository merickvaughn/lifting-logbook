import { ApiClientError } from '@lifting-logbook/api-client';

/**
 * Workout pages and a renumbered macrocycle (proposal decision 3, #1198). A macrocycle's
 * number, and so its URLs, can change; its stable id can't. Pages follow the number they read,
 * and a write the API refuses as `macrocycle-moved` reloads at the macrocycle's new number.
 */

/** `pathname` with its `/macrocycle/<n>` segment set to `macrocycleNum`. */
export function withMacrocycleNum(pathname: string, macrocycleNum: number): string {
  return pathname.replace(/^\/macrocycle\/[^/]+/, `/macrocycle/${macrocycleNum}`);
}

/**
 * Where a workout page whose URL says `urlNum` belongs, when the workout it read is
 * macrocycle `readNum`: null when they agree. The read always names the current macrocycle,
 * so following it once can't loop.
 */
export function movedWorkoutPath(pathname: string, urlNum: number, readNum: number): string | null {
  return urlNum === readNum ? null : withMacrocycleNum(pathname, readNum);
}

/** The macrocycle's new number when the API refused a write as `macrocycle-moved`, else null. */
export function movedMacrocycleNum(err: unknown): number | null {
  if (!(err instanceof ApiClientError) || err.code !== 'macrocycle-moved') return null;
  const num = err.body?.macrocycleNum;
  return typeof num === 'number' && Number.isInteger(num) ? num : null;
}

/**
 * The browser navigation a reload goes through. An object, so a test can replace `assign`
 * (jsdom can't navigate) while the real {@link followMovedMacrocycle} runs.
 */
export const browserNavigation = {
  assign(url: string): void {
    window.location.assign(url);
  },
};

/**
 * The query parameter a link carries the macrocycle's id in, so the page it opens can send it
 * without reading the workout again. A stale one is caught by the write (`macrocycle-moved`).
 */
export const MACROCYCLE_ID_PARAM = 'macrocycleId';

/** `href` with the macrocycle's id appended as {@link MACROCYCLE_ID_PARAM}, when there is one. */
export function withMacrocycleId(href: string, macrocycleId: string | undefined): string {
  if (!macrocycleId) return href;
  return `${href}${href.includes('?') ? '&' : '?'}${MACROCYCLE_ID_PARAM}=${encodeURIComponent(macrocycleId)}`;
}

/** Reloads the current page at the macrocycle's new number, keeping its query. */
export function reloadAtMacrocycle(macrocycleNum: number): void {
  browserNavigation.assign(withMacrocycleNum(window.location.pathname, macrocycleNum) + window.location.search);
}

/** The codes whose API message is written for the lifter, so the page shows it as is. */
const LIFTER_MESSAGE_CODES = new Set([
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
 * What to tell the lifter about a failed write: the API's own message for an import holding
 * the lock (409 `import-in-progress`), a page that still has no macrocycle id after a reload
 * (400 `macrocycle-id-required`), a write to a macrocycle that is no longer current (409
 * `macrocycle-not-current`), or a page whose macrocycle no longer exists (404
 * `macrocycle-not-found`, as after deleting and starting again). The last three ask for a
 * reload, which a retry can't replace, and name no internal id. A set given two modifications
 * with their own max (400 `one-own-modification`) also gets the API's message, as does a write to
 * imported history (409 `macrocycle-read-only`). Anything else is `fallback`.
 */
export function writeFailureMessage(err: unknown, fallback: string): string {
  return err instanceof ApiClientError && err.code !== undefined && LIFTER_MESSAGE_CODES.has(err.code) && err.message
    ? err.message
    : fallback;
}

/** Where the last reload for a missing macrocycle id is recorded, as `{ page, at }`. */
const ID_RELOAD_KEY = 'macrocycle-id-reload';
/** How long after that reload the same page gets the API's message instead of another one. */
const ID_RELOAD_WINDOW_MS = 60_000;

/**
 * Records a reload of `page` for a missing id, and returns false when the page had one within
 * {@link ID_RELOAD_WINDOW_MS}, or when session storage can't record it: reloading again could
 * then repeat with nothing said.
 */
function claimIdReload(page: string): boolean {
  try {
    const last = JSON.parse(window.sessionStorage.getItem(ID_RELOAD_KEY) ?? 'null') as { page?: unknown; at?: unknown } | null;
    if (last?.page === page && typeof last.at === 'number' && Date.now() - last.at < ID_RELOAD_WINDOW_MS) return false;
    window.sessionStorage.setItem(ID_RELOAD_KEY, JSON.stringify({ page, at: Date.now() }));
    return true;
  } catch {
    return false;
  }
}

/**
 * Handles a write the API refused because the page is stale, and returns true: reloads at the
 * new number for `macrocycle-moved`, and reloads the page as it is for a 400
 * `macrocycle-id-required`, which a page loaded before it read the macrocycle's id gets
 * (#1200); the reload reads it. A page loaded while an import held the lock has no id either,
 * so a page reloaded for it within the last minute isn't reloaded again: the call returns false
 * and the caller shows the API's message ({@link writeFailureMessage}). Any other error,
 * including the other two 409 codes (`import-in-progress`, a duplicate set), returns false for
 * the caller to report.
 */
export function followMovedMacrocycle(err: unknown): boolean {
  if (err instanceof ApiClientError && err.code === 'macrocycle-id-required') {
    const page = window.location.pathname + window.location.search;
    if (!claimIdReload(page)) return false;
    browserNavigation.assign(page);
    return true;
  }
  const num = movedMacrocycleNum(err);
  if (num === null) return false;
  reloadAtMacrocycle(num);
  return true;
}
