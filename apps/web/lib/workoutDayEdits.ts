// The day's changes to a workout's set list (#1579), whose shape is defined with the logger's other
// data in the view-model package (#1666). They write nothing to the API until a set is logged, so
// they are kept on the device, under the logger's draft-key prefix. The logger and the rest timer
// both read them (#1744), so they live here rather than with the logger's route. Storage failures
// fail open silently, as `workoutDraftStorage.ts` explains.

import type { AddedSet, DayPairing, WorkoutDayEdits } from '@lifting-logbook/view-models';

const KEY_PREFIX = 'workout-draft';

function isBrowser(): boolean {
  return typeof window !== 'undefined';
}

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

/** Where the day's capped zones keep their start times (#2066), beside the day's edits. */
export function buildZoneStartsKey(
  program: string,
  macrocycleNum: number,
  workoutNum: number,
  macrocycleId?: string,
): string {
  return `${buildDayEditsKey(program, macrocycleNum, workoutNum, macrocycleId)}:zones`;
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
    // Same rationale as workoutDraftStorage's writeDraft.
  }
}
