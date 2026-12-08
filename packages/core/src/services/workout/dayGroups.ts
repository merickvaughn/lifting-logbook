import type { ProgramDayGroupLift } from '@lifting-logbook/types';
import { liftIdFor } from '../../catalog/liftIdentity';
import type { PlannedLift } from './applyLiftOverrides';

/** A program-day group as {@link applyDayGroups} reads it: its id and its members. */
export interface DayGroup {
  id: string;
  lifts: readonly ProgramDayGroupLift[];
}

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

/**
 * Groups a workout's planned lifts by its day's program-day groups (#1743), once the workout's
 * overrides are applied (`resolveDayPrescriptions`), so the groups follow its swaps, removes and
 * adds:
 *
 * - A member is the planned entry of its lift (by `keyOf`, which makes two spellings of one lift
 *   one) at its occurrence. A member swapped for another lift, or removed, is not there.
 * - A lift already in a row's group (#1739) stays in it, and a lift an earlier group took stays in
 *   that one: a lift is in one group.
 * - A group with fewer than two members on the workout is dropped.
 * - Each group kept takes the first letter, `A` to `Z`, that no row group and no earlier group of
 *   the workout has, so its letter never clashes with a row's. Groups are taken in the order given
 *   (the order they were made). One with no letter left is dropped.
 *
 * A workout's opted-out groups (`ungroup` overrides) are the caller's to leave out of `groups`.
 */
export function applyDayGroups(
  planned: readonly PlannedLift[],
  groups: readonly DayGroup[],
  keyOf: (lift: string) => string = liftIdFor,
): PlannedLift[] {
  const used = new Set(planned.flatMap(({ group }) => (group ? [group] : [])));
  const taken = new Map<number, { group: string; dayGroupId: string }>();
  const free = (i: number) => !planned[i]?.group && !taken.has(i);
  const keys = planned.map(({ lift }) => keyOf(lift));
  for (const { id, lifts } of groups) {
    const members: number[] = [];
    for (const member of lifts) {
      const key = keyOf(member.lift);
      const i = planned.findIndex(
        (l, index) =>
          free(index) && !members.includes(index) && (l.occurrence ?? 0) === (member.occurrence ?? 0) && keys[index] === key,
      );
      if (i >= 0) members.push(i);
    }
    if (members.length < 2) continue;
    const letter = [...LETTERS].find((c) => !used.has(c));
    if (letter === undefined) continue;
    used.add(letter);
    for (const i of members) taken.set(i, { group: letter, dayGroupId: id });
  }
  return planned.map((lift, i) => {
    const day = taken.get(i);
    return day ? { ...lift, ...day } : lift;
  });
}
