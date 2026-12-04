// Persistence for the rest timer: durations, behavior flags, and the in-flight run.
//
// One versioned localStorage key holds all of it, which is what lets the timer page
// and the workout-detail dock share a live run with no server round-trip — navigate
// between them and the countdown continues. `normalizeTimerSettings` in
// @lifting-logbook/core treats whatever comes back as untrusted, so a hand-edited,
// truncated, or older-schema blob degrades to working defaults rather than to a
// dial rendering NaN.
//
// This module is deliberately the ONLY seam that touches storage, so moving timer
// settings server-side later (issue #958's follow-up) is a one-file change: swap the
// bodies here for api-client calls and every caller is unaffected.
//
// Storage failures (quota exceeded, disabled storage, corrupted JSON) fail open
// silently rather than routing through logClientError — that helper is scoped to API
// mutation failures and beacons every call, so sending it a benign browser condition
// would spam telemetry for something that is not a production incident. Same
// rationale, and the same shape, as workoutDraftStorage.ts.

import {
  isTimerPhaseKey,
  normalizeClassifications,
  normalizeTimerSettings,
} from '@lifting-logbook/core';
import type { TimerRunState, TimerSettings, TimerWorkoutKey } from '@lifting-logbook/core';

/** Versioned so a future schema change can migrate rather than clobber. */
export const TIMER_STORAGE_KEY = 'll.timer.v1';

/**
 * Shape version of the *queue* a persisted run's `idx` addresses.
 *
 * `TimerRunState.idx` is a bare index into the built queue, and the queue's shape
 * is derived from code, not from anything stored — so a release that changes how
 * many phases a set expands to silently re-points every in-flight run. Adding the
 * activation phase (#960) did exactly that: a run recorded at the index of
 * `Set 1` resumes on the activation that now precedes it, and `startedAt` is
 * carried over, so elapsed time recorded against a 60 s set is applied to a
 * 240 s rest.
 *
 * Re-anchoring cannot catch this. `reanchorIndex` (ADR-035 Amendment 4) finds a
 * run's phase by position, and when that position no longer exists it moves on
 * to the next surviving phase without checking which lift it belongs to. That is
 * right within one plan, where a phase disappears because a warm-up was skipped
 * or a duration went to zero, but wrong once the plan itself has changed shape.
 *
 * Bump this whenever a change alters the phases `buildTimerQueue` emits for a
 * given plan, or changes what a run needs in order to be re-anchored (shape 3
 * added the persisted `on` key — issue #980), or changes the plan an existing
 * workout resolves to. Shape 4 is that last case (#1014): a workout now plans
 * its own day's lifts rather than the whole week's, and gains its week-2+ sets,
 * so a run anchored in the old queue could re-anchor onto another lift's set
 * instead of ending. Shape 5 (#1039) renamed the run's workout key from
 * `cycleNum` to `macrocycleNum`; a shape-4 run no longer passes `isWorkoutKey`,
 * and the bump makes that drop deliberate rather than incidental. Shape 6 (#1060)
 * queues the day's focus lifts, which can sit before or among the planned ones, so a
 * planned lift's `liftIndex` no longer equals its position in the workout and a
 * shape-5 run would re-anchor onto a focus lift's set. A run written under a different
 * version is dropped rather than resumed at the wrong phase: a run is minutes of
 * ephemeral position (the lifter taps Start again), whereas a silently wrong
 * countdown is indistinguishable from a working one. Settings are stored beside
 * it and are unaffected — they migrate field-by-field through
 * `normalizeTimerSettings` instead.
 */
export const TIMER_RUN_SHAPE = 6;

interface StoredBlob {
  settings: unknown;
  run: unknown;
  /** {@link TIMER_RUN_SHAPE} at the time `run` was written. Absent pre-#960. */
  runShape?: unknown;
}

function isBrowser(): boolean {
  return typeof window !== 'undefined';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readBlob(): StoredBlob {
  if (!isBrowser()) return { settings: null, run: null };
  try {
    const raw = window.localStorage.getItem(TIMER_STORAGE_KEY);
    if (raw === null) return { settings: null, run: null };
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) return { settings: null, run: null };
    return {
      settings: parsed.settings ?? null,
      run: parsed.run ?? null,
      runShape: parsed.runShape,
    };
  } catch {
    // Corrupted JSON, or localStorage access itself throwing (e.g. SecurityError in
    // a locked-down browser context). Fail open — see module doc comment above.
    return { settings: null, run: null };
  }
}

function writeBlob(blob: StoredBlob): void {
  if (!isBrowser()) return;
  try {
    window.localStorage.setItem(TIMER_STORAGE_KEY, JSON.stringify(blob));
  } catch {
    // QuotaExceededError, or a SecurityError when storage is disabled. Best-effort:
    // the timer keeps running from memory, it just won't survive a reload.
  }
}

/** Settings as persisted, normalized to a complete, usable blob. Never throws. */
export function loadTimerSettings(): TimerSettings {
  return normalizeTimerSettings(readBlob().settings);
}

/** Persists settings, leaving any in-flight run untouched. */
export function saveTimerSettings(settings: TimerSettings): void {
  const previous = readBlob();
  writeBlob({ settings, run: previous.run, runShape: previous.runShape });
}

// ---------------------------------------------------------------------------
// Run state
// ---------------------------------------------------------------------------

function isWorkoutKey(value: unknown): value is TimerWorkoutKey {
  if (!isRecord(value)) return false;
  return (
    typeof value.program === 'string' &&
    typeof value.macrocycleNum === 'number' &&
    typeof value.workoutNum === 'number' &&
    (value.macrocycleId === undefined || typeof value.macrocycleId === 'string')
  );
}

/**
 * `TimerRunState`, minus the one field {@link isRunShape} does not validate.
 *
 * `classifications` is deliberately not checked by that guard — a run persisted
 * before that field existed, or one whose value is malformed, still passes.
 * Narrowing to this type instead of `TimerRunState` makes that gap something
 * the compiler enforces rather than something only this comment says: reading
 * `.classifications` off a value `isRunShape` alone narrowed is a type error,
 * not just a documented mistake, and every caller is routed through
 * `normalizeClassifications` (see `loadTimerRun`) to get a real value.
 */
type UnvalidatedRun = Omit<TimerRunState, 'classifications'> & { classifications?: unknown };

/**
 * Runtime narrowing rather than a cast — a persisted run drives array indexing
 * and arithmetic the moment it is restored, so an unvalidated shape would surface
 * as a crash or a frozen dial rather than as a type error.
 *
 * Narrows to {@link UnvalidatedRun}, not `TimerRunState` — see that type's doc
 * for why `classifications` is excluded. `loadTimerRun` closes the gap
 * immediately afterward by overwriting it with `normalizeClassifications`'s
 * output, the same always-succeeds contract `normalizeTimerSettings` already
 * gives the settings half of this blob.
 */
function isRunShape(value: unknown): value is UnvalidatedRun {
  if (!isRecord(value)) return false;
  return (
    typeof value.idx === 'number' &&
    Number.isInteger(value.idx) &&
    value.idx >= 0 &&
    typeof value.startedAt === 'number' &&
    Number.isFinite(value.startedAt) &&
    typeof value.pausedMs === 'number' &&
    Number.isFinite(value.pausedMs) &&
    (value.pausedAt === null ||
      (typeof value.pausedAt === 'number' && Number.isFinite(value.pausedAt))) &&
    typeof value.bonus === 'number' &&
    Number.isFinite(value.bonus) &&
    isWorkoutKey(value.workout) &&
    // The anchor is what a rebuilt queue re-derives `idx` from, so a run
    // without a valid one cannot be placed and is dropped (issue #980).
    isTimerPhaseKey(value.on)
  );
}

/**
 * Whether two keys name the same workout. With the macrocycle's stable id on both, the id
 * decides, so a run follows its macrocycle when its number changes (#1198). A key without
 * one, such as a run saved before ids, falls back to the number.
 */
export function sameWorkout(a: TimerWorkoutKey, b: TimerWorkoutKey): boolean {
  if (a.program !== b.program || a.workoutNum !== b.workoutNum) return false;
  return a.macrocycleId !== undefined && b.macrocycleId !== undefined
    ? a.macrocycleId === b.macrocycleId
    : a.macrocycleNum === b.macrocycleNum;
}

/**
 * The persisted run, but only if it belongs to `workout`.
 *
 * A run left behind on Tuesday's session must not resurrect the dock on
 * Thursday's — the workout key is what makes "shared across routes" mean
 * "shared across routes *for this workout*".
 */
export function loadTimerRun(workout: TimerWorkoutKey): TimerRunState | null {
  const blob = readBlob();
  // A run whose `idx` was recorded against a different queue shape addresses a
  // different phase now — see TIMER_RUN_SHAPE. Dropped rather than resumed, and
  // checked before the shape guard so a stale run never reaches the arithmetic.
  if (blob.runShape !== TIMER_RUN_SHAPE) return null;
  const run = blob.run;
  if (!isRunShape(run)) return null;
  if (!sameWorkout(run.workout, workout)) return null;
  // `run` is `UnvalidatedRun` here — `.classifications` is `unknown`, not yet a
  // real value. This is what makes it one. The run takes the caller's key, so a run
  // saved before ids, or before a renumbering, is saved under the current one (#1198).
  return { ...run, workout, classifications: normalizeClassifications(run.classifications) };
}

const PROVISIONAL_ID = 'provisional-';

/**
 * A key for a workout that has no number yet: a new non-cycle workout, which its first set
 * starts (#1571). Its id is a token of this page's own, so no other new workout's run matches it.
 * When the page's key changes to the workout's, `useWorkoutTimer` keeps a run started under this
 * one.
 */
export function provisionalWorkoutKey(program: string, macrocycleNum: number): TimerWorkoutKey {
  const token = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  return { program, macrocycleNum, workoutNum: 0, macrocycleId: `${PROVISIONAL_ID}${token}` };
}

/** Whether `key` came from {@link provisionalWorkoutKey}. */
export function isProvisionalWorkoutKey(key: TimerWorkoutKey): boolean {
  return key.macrocycleId?.startsWith(PROVISIONAL_ID) === true;
}

/** Persists the run, leaving settings untouched. `null` ends the session. */
export function saveTimerRun(run: TimerRunState | null): void {
  writeBlob({ settings: readBlob().settings, run, runShape: TIMER_RUN_SHAPE });
}
