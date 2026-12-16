// Lightweight, best-effort localStorage cache for the ONE set currently being typed
// but not yet submitted. Every CONFIRMED set already survives a crash via its own
// immediate POST/PATCH (see WorkingSetRow.tsx handleLog/handleSave) — this module
// exists solely to protect whatever is mid-keystroke in an unlogged WorkingSetRow.
// Deliberately tiny: no TTL, no cross-tab sync, no retry queue. A lost or stale
// draft degrades to "no draft" (falls back to plan defaults) — never a data-loss or
// correctness bug, since the source of truth is always the server record.
//
// Three more things are kept beside it, each lost to Finish workout, to the lift leaving the
// workout (`clearLiftDrafts`) and to a new workout taking a deleted one's number
// (`clearWorkoutDrafts`), and each cleared on its own by a log:
//
// - A set's typed drop or rest-pause stages (#2293), under its key plus `:stages`. Logging the set
//   clears them with its draft.
// - A lift occurrence's modification toggles (#1152), under `buildModificationsDraftKey`. They
//   decide what the occurrence's next set sends. Logging a set clears them once it holds the same
//   ones, and a lost one falls back to the last logged set, then to none.
// - The amounts typed for those modifications (#2293), under the toggles' key plus `:amounts`.
//   Logging a set clears each amount it holds; a different one, typed while the log was in flight
//   or for a modification that is off, stays.
//
// A complex's rounds added but not saved (#2180) are kept too, under `buildComplexDraftKey`, and
// cleared only when they are saved or discarded. Finish workout keeps them: nothing else says the
// rounds weren't logged.
//
// Storage failures (quota exceeded, disabled storage, corrupted JSON) are handled by
// failing open silently rather than through logClientError — that helper is scoped to
// API mutation failures (see apps/web/lib/log-client-error.ts) and beacons every call;
// routing a per-keystroke local write failure through it would spam a telemetry beacon
// for a benign, expected browser condition rather than a production incident.

import { liftRecordSetSegment, withOccurrence } from '@lifting-logbook/core';
import { savedStageEntries, type LiftData, type SetEntryDraft, type StageEntries } from '@lifting-logbook/view-models';

/** A set form's draft, the shape `initialSetEntry` reads (#1666). */
export type WorkoutSetDraft = SetEntryDraft;

const KEY_PREFIX = 'workout-draft';

/**
 * A set's draft key. With the macrocycle's stable id it's keyed by that id (#1198), so a draft
 * follows its macrocycle when the number changes and never shows on another macrocycle. Without
 * one it's the key drafts had before, by program and number.
 */
export function buildDraftKey(
  program: string,
  macrocycleNum: number,
  workoutNum: number,
  lift: string,
  setNum: number,
  // Which occurrence of `lift` in the workout (#1027). A first occurrence's key is the
  // one it had before occurrences existed, so a draft typed before this shipped survives.
  occurrence?: number,
  macrocycleId?: string,
): string {
  const set = liftRecordSetSegment({ setNum, ...withOccurrence(occurrence) });
  return macrocycleId
    ? `${KEY_PREFIX}:id:${macrocycleId}:${workoutNum}:${lift}:${set}`
    : `${KEY_PREFIX}:${program}:${macrocycleNum}:${workoutNum}:${lift}:${set}`;
}

function isBrowser(): boolean {
  return typeof window !== 'undefined';
}

// Real runtime narrowing (not a suppression) — validates JSON.parse's `unknown` result
// before trusting its shape, so callers never need an unsafe `as WorkoutSetDraft` cast.
function isDraftShape(value: unknown): value is WorkoutSetDraft {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.weight === 'string' &&
    typeof v.reps === 'string' &&
    typeof v.notes === 'string' &&
    (v.weightTyped === undefined || typeof v.weightTyped === 'boolean') &&
    (v.repsTyped === undefined || typeof v.repsTyped === 'boolean')
  );
}

/**
 * What's stored at `key`. With nothing there, what's under `legacyKey` (the number-keyed key a page
 * uses while it has no macrocycle id) is moved to `key` and returned, so a draft typed before the
 * page had the id isn't lost (#1198).
 */
function readMoved(key: string, legacyKey: string | undefined): string | null {
  const raw = window.localStorage.getItem(key);
  if (raw !== null || legacyKey === undefined) return raw;
  const legacy = window.localStorage.getItem(legacyKey);
  if (legacy !== null) {
    window.localStorage.setItem(key, legacy);
    window.localStorage.removeItem(legacyKey);
  }
  return legacy;
}

/** The draft at `key`, moved there from `legacyKey` when only that one has it (`readMoved`). */
export function readDraft(key: string, legacyKey?: string): WorkoutSetDraft | null {
  if (!isBrowser()) return null;
  try {
    const raw = readMoved(key, legacyKey);
    if (raw === null) return null;
    const parsed: unknown = JSON.parse(raw);
    return isDraftShape(parsed) ? parsed : null;
  } catch {
    // Corrupted JSON, or localStorage access itself throwing (e.g. SecurityError in a
    // locked-down browser context). Fail open — see module doc comment above.
    return null;
  }
}

export function writeDraft(key: string, draft: WorkoutSetDraft): void {
  if (!isBrowser()) return;
  try {
    window.localStorage.setItem(key, JSON.stringify(draft));
  } catch {
    // QuotaExceededError or a SecurityError when storage is disabled. Best-effort:
    // proceed without persisting rather than disrupt typing.
  }
}

/**
 * Where a set's typed drop or rest-pause stages are kept, beside its draft at `key` (#2293): apart
 * from it, so a stage typed alone doesn't freeze the set's planned weight.
 */
const stagesKey = (key: string) => `${key}:stages`;

/** The stages typed for the set whose draft is at `key`, moved from `legacyKey` as `readDraft` does. */
export function readStagesDraft(key: string, legacyKey?: string): StageEntries | null {
  if (!isBrowser()) return null;
  try {
    const raw = readMoved(stagesKey(key), legacyKey === undefined ? undefined : stagesKey(legacyKey));
    return raw === null ? null : savedStageEntries(JSON.parse(raw));
  } catch {
    return null;
  }
}

export function writeStagesDraft(key: string, stages: StageEntries): void {
  if (!isBrowser()) return;
  try {
    window.localStorage.setItem(stagesKey(key), JSON.stringify(stages));
  } catch {
    // Same rationale as writeDraft.
  }
}

/**
 * The key of a lift occurrence's toggled modifications, kept beside its set drafts so a toggle
 * changed before a set is logged survives a reload (#1152).
 */
export function buildModificationsDraftKey(
  program: string,
  macrocycleNum: number,
  workoutNum: number,
  lift: string,
  occurrence?: number,
  macrocycleId?: string,
): string {
  return `${buildDraftKey(program, macrocycleNum, workoutNum, lift, 0, occurrence, macrocycleId)}:modifications`;
}

/** The modification ids saved at `key`, or `null` when there are none or they can't be read. */
export function readModificationsDraft(key: string): string[] | null {
  if (!isBrowser()) return null;
  try {
    const raw = window.localStorage.getItem(key);
    if (raw === null) return null;
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) && parsed.every((id) => typeof id === 'string') ? parsed : null;
  } catch {
    return null;
  }
}

export function writeModificationsDraft(key: string, ids: readonly string[]): void {
  if (!isBrowser()) return;
  try {
    window.localStorage.setItem(key, JSON.stringify(ids));
  } catch {
    // Same rationale as writeDraft.
  }
}

/** Where the amounts typed for an occurrence's modifications are kept, beside its toggles at `key` (#2293). */
const amountsKey = (key: string) => `${key}:amounts`;

/**
 * The typed amounts by modification id, or `null` when there are none or they can't be read. Moved
 * from `legacyKey` as `readDraft` does.
 */
export function readAmountsDraft(key: string, legacyKey?: string): Record<string, string> | null {
  if (!isBrowser()) return null;
  try {
    const raw = readMoved(amountsKey(key), legacyKey === undefined ? undefined : amountsKey(legacyKey));
    const parsed: unknown = JSON.parse(raw ?? 'null');
    if (typeof parsed !== 'object' || parsed === null) return null;
    const typed = Object.entries(parsed).filter((e): e is [string, string] => typeof e[1] === 'string');
    return Object.fromEntries(typed);
  } catch {
    return null;
  }
}

export function writeAmountsDraft(key: string, amounts: Readonly<Record<string, string>>): void {
  if (!isBrowser()) return;
  try {
    window.localStorage.setItem(amountsKey(key), JSON.stringify(amounts));
  } catch {
    // Same rationale as writeDraft.
  }
}

export function clearAmountsDraft(key: string): void {
  if (!isBrowser()) return;
  try {
    window.localStorage.removeItem(amountsKey(key));
  } catch {
    // Same rationale as writeDraft.
  }
}

// The day's edits to a workout's set list are kept by `@/lib/workoutDayEdits` (#1744).

export function clearDraft(key: string): void {
  if (!isBrowser()) return;
  try {
    window.localStorage.removeItem(key);
    window.localStorage.removeItem(stagesKey(key));
    window.localStorage.removeItem(amountsKey(key));
  } catch {
    // Same rationale as writeDraft.
  }
}

/** A workout's place, which keys its drafts. */
export interface DraftWorkout {
  program: string;
  macrocycleNum: number;
  macrocycleId: string | undefined;
  workoutNum: number;
}

/** The key of the rounds staged in the workout's complex at `ordinal` (#2180). */
export function buildComplexDraftKey(workout: DraftWorkout, ordinal: number): string {
  const { program, macrocycleNum, workoutNum, macrocycleId } = workout;
  return macrocycleId
    ? `${KEY_PREFIX}:id:${macrocycleId}:${workoutNum}:complex:${ordinal}`
    : `${KEY_PREFIX}:${program}:${macrocycleNum}:${workoutNum}:complex:${ordinal}`;
}

/** A complex card's typed weight and the rounds added but not saved. */
export interface ComplexDraft {
  /** The complex's name and its lifts, in order: the place can be given to another complex. */
  of: string[];
  weight: string;
  rounds: { round: number; reps: string[] }[];
}

/** The rounds staged at `key` for the complex `of` names, moved from `legacyKey` as `readDraft` does. */
export function readComplexDraft(key: string, legacyKey: string | undefined, of: string[]): ComplexDraft | null {
  if (!isBrowser()) return null;
  try {
    const parsed: unknown = JSON.parse(readMoved(key, legacyKey) ?? 'null');
    if (typeof parsed !== 'object' || parsed === null) return null;
    const { of: stored, weight, rounds } = parsed as Record<string, unknown>;
    if (typeof weight !== 'string' || !Array.isArray(rounds)) return null;
    if (JSON.stringify(stored) !== JSON.stringify(of)) return null;
    const fits = rounds.every(
      (r: { round?: unknown; reps?: unknown } | null) =>
        Number.isInteger(r?.round) &&
        Array.isArray(r?.reps) &&
        r.reps.length === of.length - 1 &&
        r.reps.every((reps) => typeof reps === 'string'),
    );
    return fits ? { of, weight, rounds } : null;
  } catch {
    return null;
  }
}

export function writeComplexDraft(key: string, draft: ComplexDraft): void {
  if (!isBrowser()) return;
  try {
    window.localStorage.setItem(key, JSON.stringify(draft));
  } catch {
    // Same rationale as writeDraft.
  }
}

/** `buildModificationsDraftKey` for a lift occurrence of `workout`. */
export function liftModificationsDraftKey(
  workout: DraftWorkout,
  lift: Pick<LiftData, 'lift' | 'occurrence'>,
): string {
  const { program, macrocycleNum, workoutNum, macrocycleId } = workout;
  return buildModificationsDraftKey(program, macrocycleNum, workoutNum, lift.lift, lift.occurrence, macrocycleId);
}

/** The number-keyed `liftModificationsDraftKey` from before the page had an id (#1198), if it has one now. */
export function legacyLiftModificationsDraftKey(
  workout: DraftWorkout,
  lift: Pick<LiftData, 'lift' | 'occurrence'>,
): string | undefined {
  return workout.macrocycleId ? liftModificationsDraftKey({ ...workout, macrocycleId: undefined }, lift) : undefined;
}

/**
 * Clears every draft kept under `workout`, under the macrocycle's id and the number-keyed key from
 * before it (#1198). A workout that takes a deleted workout's number calls it, so the deleted
 * workout's unlogged sets don't show again in the new one (#1894).
 */
export function clearWorkoutDrafts(workout: DraftWorkout): void {
  if (!isBrowser()) return;
  const { program, macrocycleNum, workoutNum, macrocycleId } = workout;
  const prefixes = [`${KEY_PREFIX}:${program}:${macrocycleNum}:${workoutNum}:`];
  if (macrocycleId) prefixes.push(`${KEY_PREFIX}:id:${macrocycleId}:${workoutNum}:`);
  try {
    const storage = window.localStorage;
    const keys = Array.from({ length: storage.length }, (_, i) => storage.key(i));
    for (const key of keys) {
      if (key !== null && prefixes.some((p) => key.startsWith(p))) storage.removeItem(key);
    }
  } catch {
    // Same rationale as writeDraft: a draft is a convenience, and storage can refuse.
  }
}

/**
 * Clears a lift occurrence's toggles and typed amounts, and the draft and typed stages of each of
 * its sets, under the macrocycle's id and the number-keyed key from before it (#1198). `lift`
 * carries every set it shows, today's added ones included.
 */
export function clearLiftDrafts(
  workout: DraftWorkout,
  lift: Pick<LiftData, 'lift' | 'occurrence' | 'workingSets'>,
): void {
  const { program, macrocycleNum, workoutNum, macrocycleId } = workout;
  clearDraft(liftModificationsDraftKey(workout, lift));
  clearDraft(liftModificationsDraftKey({ ...workout, macrocycleId: undefined }, lift));
  for (const ws of lift.workingSets) {
    clearDraft(buildDraftKey(program, macrocycleNum, workoutNum, lift.lift, ws.setNum, lift.occurrence, macrocycleId));
    clearDraft(buildDraftKey(program, macrocycleNum, workoutNum, lift.lift, ws.setNum, lift.occurrence));
  }
}
