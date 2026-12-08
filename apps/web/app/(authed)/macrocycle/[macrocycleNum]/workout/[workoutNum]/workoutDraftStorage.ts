// Lightweight, best-effort localStorage cache for the ONE set currently being typed
// but not yet submitted. Every CONFIRMED set already survives a crash via its own
// immediate POST/PATCH (see WorkingSetRow.tsx handleLog/handleSave) — this module
// exists solely to protect whatever is mid-keystroke in an unlogged WorkingSetRow.
// Deliberately tiny: no TTL, no cross-tab sync, no retry queue. A lost or stale
// draft degrades to "no draft" (falls back to plan defaults) — never a data-loss or
// correctness bug, since the source of truth is always the server record.
//
// The one other thing kept here is a lift occurrence's modification toggles (#1152), under
// `buildModificationsDraftKey`. They decide what the occurrence's next set sends, so the logger
// treats them with more care: logging a set clears them (the logged set then holds them), Finish
// workout sweeps them, and a lost one falls back to the last logged set, then to none.
//
// Storage failures (quota exceeded, disabled storage, corrupted JSON) are handled by
// failing open silently rather than through logClientError — that helper is scoped to
// API mutation failures (see apps/web/lib/log-client-error.ts) and beacons every call;
// routing a per-keystroke local write failure through it would spam a telemetry beacon
// for a benign, expected browser condition rather than a production incident.

import { liftRecordSetSegment, withOccurrence } from '@lifting-logbook/core';
import type { AddedSet, DayPairing, LiftData, SetEntryDraft, WorkoutDayEdits } from '@lifting-logbook/view-models';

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
 * The draft at `key`. With no draft there, one saved under `legacyKey` (the number-keyed key a
 * page used before it had the macrocycle's id) is moved to `key` and returned, so a draft typed
 * across the deploy isn't lost (#1198).
 */
export function readDraft(key: string, legacyKey?: string): WorkoutSetDraft | null {
  if (!isBrowser()) return null;
  try {
    let raw = window.localStorage.getItem(key);
    if (raw === null && legacyKey !== undefined) {
      raw = window.localStorage.getItem(legacyKey);
      if (raw !== null) {
        window.localStorage.setItem(key, raw);
        window.localStorage.removeItem(legacyKey);
      }
    }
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

// The day's changes to a workout's set list (#1579), whose shape is defined with the logger's other
// data in the view-model package (#1666). They write nothing to the API until a set is logged, so
// they are kept here.

export function buildDayEditsKey(
  program: string,
  macrocycleNum: number,
  workoutNum: number,
  macrocycleId?: string,
): string {
  return macrocycleId
    ? `${KEY_PREFIX}:id:${macrocycleId}:${workoutNum}:day-edits`
    : `${KEY_PREFIX}:${program}:${macrocycleNum}:${workoutNum}:day-edits`;
}

function isAddedSet(value: unknown): value is AddedSet {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return typeof v.setNum === 'number' && typeof v.totalLoad === 'number' && typeof v.reps === 'number';
}

function isDayPairing(value: unknown): value is DayPairing {
  if (typeof value !== 'object' || value === null) return false;
  const { label, members } = value as Record<string, unknown>;
  return (
    typeof label === 'string' &&
    Array.isArray(members) &&
    members.every((m: unknown) => {
      if (typeof m !== 'object' || m === null) return false;
      const { lift, occurrence } = m as Record<string, unknown>;
      return typeof lift === 'string' && (occurrence === undefined || typeof occurrence === 'number');
    })
  );
}

/** The day's edits saved at `key`, or none when there are none or they can't be read. */
export function readDayEdits(key: string): WorkoutDayEdits {
  const none: WorkoutDayEdits = { added: {}, dropped: [] };
  if (!isBrowser()) return none;
  try {
    const raw = window.localStorage.getItem(key);
    if (raw === null) return none;
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) return none;
    const { added, dropped, answered, pairings } = parsed as Record<string, unknown>;
    if (typeof added !== 'object' || added === null || !Array.isArray(dropped)) return none;
    const sets: Record<string, AddedSet[]> = {};
    for (const [lift, list] of Object.entries(added)) {
      if (!Array.isArray(list) || !list.every(isAddedSet)) return none;
      sets[lift] = list;
    }
    if (!dropped.every((k): k is string => typeof k === 'string')) return none;
    // Saved before #1608, or unreadable: no answers, which at worst asks again.
    const ids =
      Array.isArray(answered) && answered.every((id): id is string => typeof id === 'string') ? answered : [];
    // Saved before #1744, or unreadable: no pairings, which at worst leaves the lifts ungrouped.
    const paired = Array.isArray(pairings) && pairings.every(isDayPairing) ? pairings : [];
    return { added: sets, dropped, ...(ids.length > 0 && { answered: ids }), ...(paired.length > 0 && { pairings: paired }) };
  } catch {
    return none;
  }
}

export function writeDayEdits(key: string, edits: WorkoutDayEdits): void {
  if (!isBrowser()) return;
  try {
    window.localStorage.setItem(key, JSON.stringify(edits));
  } catch {
    // Same rationale as writeDraft.
  }
}

export function clearDraft(key: string): void {
  if (!isBrowser()) return;
  try {
    window.localStorage.removeItem(key);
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

/** `buildModificationsDraftKey` for a lift occurrence of `workout`. */
export function liftModificationsDraftKey(
  workout: DraftWorkout,
  lift: Pick<LiftData, 'lift' | 'occurrence'>,
): string {
  const { program, macrocycleNum, workoutNum, macrocycleId } = workout;
  return buildModificationsDraftKey(program, macrocycleNum, workoutNum, lift.lift, lift.occurrence, macrocycleId);
}

/**
 * Clears a lift occurrence's toggle draft and the draft of each of its sets, under the macrocycle's
 * id and the number-keyed key from before it (#1198). `lift` carries every set it shows, today's
 * added ones included.
 */
export function clearLiftDrafts(
  workout: DraftWorkout,
  lift: Pick<LiftData, 'lift' | 'occurrence' | 'workingSets'>,
): void {
  const { program, macrocycleNum, workoutNum, macrocycleId } = workout;
  clearDraft(liftModificationsDraftKey(workout, lift));
  for (const ws of lift.workingSets) {
    clearDraft(buildDraftKey(program, macrocycleNum, workoutNum, lift.lift, ws.setNum, lift.occurrence, macrocycleId));
    clearDraft(buildDraftKey(program, macrocycleNum, workoutNum, lift.lift, ws.setNum, lift.occurrence));
  }
}
