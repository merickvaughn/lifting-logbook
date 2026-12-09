import { liftOccurrenceKey, withOccurrence } from '@lifting-logbook/core';
import type { LiftRecordResponse } from '@lifting-logbook/types';
import {
  dayGroups,
  NO_DAY_EDITS,
  setKey,
  type DayPairing,
  type DayState,
  type LiftData,
  type LoggedSet,
  type LoggerGroup,
  type WorkingSetData,
} from '@lifting-logbook/view-models';

/**
 * How far under the stage before it a drop added on this page starts. Nothing here plans the
 * lift, so it has no increment of its own, and the 1.25 default left drops nobody loads, such as
 * 223.75 after 225 (#1894). 5 is a pair of 2.5 plates, the largest weight-increment setting.
 */
export const NON_CYCLE_DROP_STEP = 5;

/** A non-cycle workout as the logger's group rules read a day (#1745). */
export interface NonCycleDay {
  /** Each lift with single sets or in a pairing, with its sets: one per round where it's grouped. */
  lifts: LiftData[];
  state: DayState;
  groups: LoggerGroup[];
  /** The ids of the sets shown on a superset's or circuit's card. */
  groupedIds: ReadonlySet<string>;
}

/** The set a round opens at: the lift's logged set before it, or an empty one. */
function roundSet(setNum: number, logged: readonly LiftRecordResponse[]): WorkingSetData {
  const before = logged.filter((r) => r.setNum < setNum).sort((a, b) => a.setNum - b.setNum).at(-1);
  return before
    ? { setNum, totalLoad: before.weight, reps: before.reps, amrap: false }
    : { setNum, totalLoad: 0, reps: 0, amrap: false, blank: true };
}

/**
 * The workout's lifts, supersets and circuits (#1745). Nothing is planned, so a lift is whatever has
 * single sets (a complex's are its card's) or is in a pairing made on this page, and the logger's
 * rules group them (`dayGroups`): by the pairing, and after a reload on another device by the
 * `setGroup` their sets carry. A pairing's lifts come first, in the order they were picked, which is
 * the order each round goes in; without it the order is the sets'. Sets are matched to a lift by the
 * name the page shows (`listing`), since an import may have stored some under an id (#1737).
 *
 * A group has a round for each set number any of its lifts has logged, at least one, and any added
 * since (`addedRounds`, by the group's tag).
 */
export function nonCycleDay(
  records: readonly LiftRecordResponse[],
  pairings: readonly DayPairing[],
  listing: (lift: string) => string,
  addedRounds: Readonly<Record<string, number>>,
): NonCycleDay {
  const byLift = new Map<string, { lift: string; occurrence?: number; logged: LiftRecordResponse[] }>();
  const entry = (lift: string, occurrence: number | undefined) => {
    const key = liftOccurrenceKey(listing(lift), occurrence);
    const found = byLift.get(key) ?? { lift, ...withOccurrence(occurrence), logged: [] };
    byLift.set(key, found);
    return found;
  };
  for (const pairing of pairings) for (const member of pairing.members) entry(member.lift, member.occurrence);
  for (const record of records) {
    if (record.complex === undefined) entry(record.lift, record.occurrence).logged.push(record);
  }

  const loggedSets = new Map<string, LoggedSet>();
  const lifts: LiftData[] = [...byLift.values()].map(({ logged, ...lift }) => {
    for (const record of logged) loggedSets.set(setKey(lift, record.setNum), record);
    return {
      ...lift,
      isBodyweightComponent: false,
      warmUpSets: [],
      workingSets: [...logged].sort((a, b) => a.setNum - b.setNum).map((r) => roundSet(r.setNum, logged)),
    };
  });
  const state: DayState = { loggedSets, dayEdits: { ...NO_DAY_EDITS, pairings: [...pairings] } };

  const groupedIds = new Set<string>();
  const groups = dayGroups(lifts, state).map((group) => {
    const rounds = Math.max(
      1,
      addedRounds[group.tag] ?? 0,
      ...group.members.flatMap((m) => m.workingSets.map((s) => s.setNum)),
    );
    const members = group.members.map((member) => {
      const logged = byLift.get(liftOccurrenceKey(listing(member.lift), member.occurrence))?.logged ?? [];
      for (const record of logged) groupedIds.add(record.id);
      return { ...member, workingSets: Array.from({ length: rounds }, (_, i) => roundSet(i + 1, logged)) };
    });
    return { ...group, members };
  });
  return { lifts, state, groups, groupedIds };
}
