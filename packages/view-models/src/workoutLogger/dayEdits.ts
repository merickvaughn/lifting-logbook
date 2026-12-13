import { MAX_SET_NUM } from '@lifting-logbook/core';
import { occurrenceKey, setKey } from './sets';
import type { AddedSet, LiftData, LoggedSet, WorkingSetData, WorkoutDayEdits } from './types';

// The day's changes to a workout's set list (#1579), and which of its sets are logged, as the
// logger reads them. Each takes the state it reads, so web and mobile hold that state as they like.

/** What the logger reads a lift's sets against: the sets logged, by `setKey`, and the day's changes. */
export interface DayState {
  loggedSets: ReadonlyMap<string, LoggedSet>;
  dayEdits: WorkoutDayEdits;
}

/** No changes to the day. */
export const NO_DAY_EDITS: WorkoutDayEdits = { added: {}, dropped: [] };

/** The sets the page passed as logged, by `setKey`. */
export function initialLoggedSets(lifts: readonly LiftData[]): Map<string, LoggedSet> {
  const m = new Map<string, LoggedSet>();
  for (const lift of lifts) {
    for (const ws of lift.workingSets) {
      if (ws.existing) m.set(setKey(lift, ws.setNum), ws.existing);
    }
  }
  return m;
}

/**
 * `prev` with the logged sets of `lifts` it doesn't have yet, or `prev` itself when there are none.
 * A day override refreshes the page in place (#1579), and a lift swapped in brings its slot's
 * logged sets under its own name. A set logged here since the page loaded is the newer copy.
 */
export function withExistingSets(
  prev: ReadonlyMap<string, LoggedSet>,
  lifts: readonly LiftData[],
): ReadonlyMap<string, LoggedSet> {
  let next: Map<string, LoggedSet> | null = null;
  for (const lift of lifts) {
    for (const ws of lift.workingSets) {
      const key = setKey(lift, ws.setNum);
      if (ws.existing && !prev.has(key)) (next ??= new Map(prev)).set(key, ws.existing);
    }
  }
  return next ?? prev;
}

/**
 * `prev` with an edited set saved. An edit keeps the set under the lift it was stored under, which
 * the saved record doesn't say (#1608).
 */
export function withEditedSet(
  prev: ReadonlyMap<string, LoggedSet>,
  key: string,
  record: LoggedSet,
): Map<string, LoggedSet> {
  const storedLift = prev.get(key)?.storedLift;
  return new Map(prev).set(key, storedLift === undefined ? record : { ...record, storedLift });
}

/** The sets added today after `lift`'s own, leaving out any whose number it now plans or logged. */
export function addedSets(lift: LiftData, dayEdits: WorkoutDayEdits): AddedSet[] {
  return (dayEdits.added[occurrenceKey(lift)] ?? []).filter((a) => !lift.workingSets.some((ws) => ws.setNum === a.setNum));
}

/** The lift with the sets added today after its own, once each: a logged one is already there. */
export function withAddedSets(lift: LiftData, dayEdits: WorkoutDayEdits): LiftData {
  const added = addedSets(lift, dayEdits);
  if (added.length === 0) return lift;
  return {
    ...lift,
    workingSets: [...lift.workingSets, ...added.map((a) => ({ ...a, amrap: false }))],
  };
}

/** A set dropped from today's list. One logged since, here or elsewhere, counts as logged. */
export function isDropped(lift: LiftData, setNum: number, state: DayState): boolean {
  const key = setKey(lift, setNum);
  return !state.loggedSets.has(key) && state.dayEdits.dropped.includes(key);
}

/** `shown`, a version of `lift`, without the sets dropped from `lift` today. */
export function withoutDropped(lift: LiftData, shown: LiftData, state: DayState): LiftData {
  return { ...shown, workingSets: shown.workingSets.filter((ws) => !isDropped(lift, ws.setNum, state)) };
}

/**
 * The lift's sets still to log or logged today: the dropped ones left out. Unplanned, since
 * planning keeps set numbers and these are read for them.
 */
export function liveSets(lift: LiftData, state: DayState): WorkingSetData[] {
  return withoutDropped(lift, withAddedSets(lift, state.dayEdits), state).workingSets;
}

/** Every one of the lift's live sets is logged. */
export function isLiftLogged(lift: LiftData, state: DayState): boolean {
  return liveSets(lift, state).every((ws) => state.loggedSets.has(setKey(lift, ws.setNum)));
}

/**
 * Every planned set logged, leaving out the ones dropped today and taking in the ones added.
 * Focus sets (#1060) don't hold up finishing: focus work is extra, and a lifter who skips it
 * today still finishes the workout.
 */
export function allSetsLogged(lifts: readonly LiftData[], state: DayState): boolean {
  const planned = lifts.filter((l) => !l.focus);
  return planned.some((l) => liveSets(l, state).length > 0) && planned.every((l) => isLiftLogged(l, state));
}

/**
 * How many of the day's planned sets are logged, counted as {@link allSetsLogged} counts them:
 * dropped sets out, added sets in, focus work left out. What ending a workout early leaves
 * unlogged (#2051).
 */
export function loggedSetCount(lifts: readonly LiftData[], state: DayState): { logged: number; planned: number } {
  const sets = lifts.filter((l) => !l.focus).flatMap((l) => liveSets(l, state).map((ws) => setKey(l, ws.setNum)));
  return { logged: sets.filter((key) => state.loggedSets.has(key)).length, planned: sets.length };
}

/**
 * Whether the logger shows the workout read-only. The page calls a workout read-only once every set
 * it knows of is logged, and it can't see the day's changes (#1579). A workout loggable when it
 * opened stays loggable for the visit, since a change's refresh can leave every known set logged
 * midway. So does one with an added set still to log.
 */
export function isWorkoutReadOnly(
  everySetLogged: boolean,
  openedLoggable: boolean,
  lifts: readonly LiftData[],
  state: DayState,
): boolean {
  return (
    everySetLogged &&
    !openedLoggable &&
    !lifts.some((l) => addedSets(l, state.dayEdits).some((a) => !state.loggedSets.has(setKey(l, a.setNum))))
  );
}

/**
 * A set that moves no max on its own (#1579): any set of a lift added for the day, any set of a
 * focus lift, and a set added past the plan. A planned set is never held, even if an added one once
 * had its number. Finish workout is where either can (#1580). A focus lift follows its block's own
 * progression, so its sets never move the program's max, even when the program trains the same
 * lift (#2232). A capped group's lift has no set count to pass (#2066): a round added in its zone
 * is one more of the zone's sets, so it isn't held.
 */
export function isHeld(lift: LiftData, setNum: number, dayEdits: WorkoutDayEdits): boolean {
  if (lift.added === true || lift.focus !== undefined) return true;
  if (lift.groupTiming?.kind === 'cap') return false;
  return addedSets(lift, dayEdits).some((a) => a.setNum === setNum);
}

/**
 * The next set number for a lift as shown (`shown`, with today's added sets), or `undefined` once
 * it would pass what a set can be numbered.
 */
export function nextSetNum(shown: LiftData): number | undefined {
  const next = Math.max(0, ...shown.workingSets.map((ws) => ws.setNum)) + 1;
  return next <= MAX_SET_NUM ? next : undefined;
}

/**
 * The set + Set adds after the lift's last, prefilled from it: what was logged, or else what was
 * planned. `shown` is the lift as the logger shows it, with today's added sets and its re-plan.
 * `undefined` once no set number is left.
 */
export function nextAddedSet(
  lift: LiftData,
  shown: LiftData,
  loggedSets: ReadonlyMap<string, LoggedSet>,
  bodyWeight: number | null,
): AddedSet | undefined {
  const setNum = nextSetNum(shown);
  if (setNum === undefined) return undefined;
  const last = shown.workingSets[shown.workingSets.length - 1];
  const logged = last && loggedSets.get(setKey(lift, last.setNum));
  // A bodyweight lift logs the added load and plans the total.
  const bodyLoad = lift.isBodyweightComponent && bodyWeight !== null ? bodyWeight : 0;
  const prefill = logged
    ? { totalLoad: logged.weight + bodyLoad, reps: logged.reps }
    : { totalLoad: last?.totalLoad ?? 0, reps: last?.reps ?? 0 };
  return { setNum, ...prefill };
}

/** `edits` with `set` added to the lift occurrence `key`. */
export function withSetAdded(edits: WorkoutDayEdits, key: string, set: AddedSet): WorkoutDayEdits {
  return { ...edits, added: { ...edits.added, [key]: [...(edits.added[key] ?? []), set] } };
}

/** `edits` with the set `key` dropped; `edits` itself when it already is. */
export function withSetDropped(edits: WorkoutDayEdits, key: string): WorkoutDayEdits {
  return edits.dropped.includes(key) ? edits : { ...edits, dropped: [...edits.dropped, key] };
}

/** `edits` with the set `key` no longer dropped. */
export function withDropUndone(edits: WorkoutDayEdits, key: string): WorkoutDayEdits {
  return { ...edits, dropped: edits.dropped.filter((k) => k !== key) };
}

/**
 * What Finish workout keeps of the day's changes, or `null` for nothing. An added set is logged or
 * left by then. A dropped one is kept, since nothing else records it, so the workout shows it
 * dropped when the lifter comes back (#1579), and so are the sets an answered reset read (#1608),
 * and the day's pairings (#1744), which group the day the same way when the lifter comes back.
 */
export function finishedDayEdits(edits: WorkoutDayEdits): WorkoutDayEdits | null {
  const { dropped, answered, pairings } = edits;
  if (dropped.length > 0 || answered || pairings?.length) {
    return { added: {}, dropped, ...(answered && { answered }), ...(pairings?.length && { pairings }) };
  }
  return null;
}

/** `edits` with `readSets` saved as answered, once each (#1608). */
export function withAnswered(edits: WorkoutDayEdits, readSets: readonly string[]): WorkoutDayEdits {
  return { ...edits, answered: [...new Set([...(edits.answered ?? []), ...readSets])] };
}
