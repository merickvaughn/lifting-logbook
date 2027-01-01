import type { AddedSet, DayPairing, WorkoutDayEdits } from './types';

// Where a device keeps the day's changes to a workout's set list (#1579), and how it reads them back.
// The web keeps them in localStorage and the phone in a file (#3437), under one key and in one form,
// so the two can't drift (ADR-050 decision 6).

const KEY_PREFIX = 'workout-draft';

/** The key a workout's day edits are kept under on the device, by its macrocycle's id when known. */
export function dayEditsKey(program: string, macrocycleNum: number, workoutNum: number, macrocycleId?: string): string {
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

/** The day's edits in a stored blob, or none when there is none or it can't be read. */
export function parseDayEdits(raw: string | null): WorkoutDayEdits {
  const none: WorkoutDayEdits = { added: {}, dropped: [] };
  if (raw === null) return none;
  try {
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
    const ids = Array.isArray(answered) && answered.every((id): id is string => typeof id === 'string') ? answered : [];
    // Saved before #1744, or unreadable: no pairings, which at worst leaves the lifts ungrouped.
    const paired = Array.isArray(pairings) && pairings.every(isDayPairing) ? pairings : [];
    return { added: sets, dropped, ...(ids.length > 0 && { answered: ids }), ...(paired.length > 0 && { pairings: paired }) };
  } catch {
    return none;
  }
}

/**
 * The day's edits kept on the device, with those made while they were read (#3437): each set added
 * and not kept yet goes after the kept ones, once per set number, and the dropped sets and answers
 * join. The kept pairings win, since a pairing is the whole day's grouping.
 */
export function mergeDayEdits(stored: WorkoutDayEdits, here: WorkoutDayEdits): WorkoutDayEdits {
  const added = { ...stored.added };
  for (const [k, sets] of Object.entries(here.added)) {
    const kept = added[k] ?? [];
    const more = sets.filter((s) => !kept.some((o) => o.setNum === s.setNum));
    if (more.length > 0) added[k] = [...kept, ...more];
  }
  const dropped = [...new Set([...stored.dropped, ...here.dropped])];
  const answered = [...new Set([...(stored.answered ?? []), ...(here.answered ?? [])])];
  const pairings = stored.pairings ?? here.pairings;
  return { added, dropped, ...(answered.length > 0 && { answered }), ...(pairings && { pairings }) };
}

/** `edits` without the added set `setNum` of `key`, and without `key` once it has none left. */
export function withAddedSetRemoved(edits: WorkoutDayEdits, key: string, setNum: number): WorkoutDayEdits {
  const sets = edits.added[key];
  if (!sets?.some((s) => s.setNum === setNum)) return edits;
  const left = sets.filter((s) => s.setNum !== setNum);
  const added = Object.fromEntries(Object.entries(edits.added).filter(([k]) => k !== key));
  return { ...edits, added: left.length > 0 ? { ...added, [key]: left } : added };
}

/** Whether `edits` holds nothing worth keeping, so the device can forget them. */
export function hasNoDayEdits(edits: WorkoutDayEdits): boolean {
  return (
    Object.values(edits.added).every((sets) => sets.length === 0) &&
    edits.dropped.length === 0 &&
    !edits.answered?.length &&
    !edits.pairings?.length
  );
}
