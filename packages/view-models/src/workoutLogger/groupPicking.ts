import { liftOccurrenceKey, lookupLift, type NamedLift } from '@lifting-logbook/core';
import { occurrenceKey } from './sets';
import type { LiftData } from './types';
import type { LoggerPosition } from './groups';

// The rules of making a group in the logger (#1744): which lift of the day a picked lift is, and
// which occurrence a lift added for the group gets. Web and mobile pick lifts by them alike.

/** Whether two stored lifts are one lift: a catalog lift by any of its names, a custom lift by name or id. */
export function sameLift(a: string, b: string, customLifts: readonly NamedLift[]): boolean {
  if (a === b) return true;
  const x = lookupLift(a, customLifts);
  const y = lookupLift(b, customLifts);
  if (x.custom || y.custom) return x.custom !== undefined && x.custom.id === y.custom?.id;
  return x.builtIn !== undefined && x.builtIn.id === y.builtIn?.id;
}

/** A lift of the day as a group being made offers it. */
export interface DayLiftChoice {
  /** Its occurrence key, which names it in a pairing. */
  key: string;
  /** As stored, which writes send. */
  lift: string;
  occurrence?: number;
  name: string;
  /** The group it is already in, such as "Superset A": it can't join another. */
  groupedIn?: string;
}

/** The lifts chosen for a group being made: the day's, by key, and lifts it doesn't have, to add for today. */
export interface GroupChoice {
  chosen: string[];
  extras: string[];
}

export type PickResult =
  | { ok: true; choice: GroupChoice }
  /** The day has the lift, but in a group already: it isn't added again. */
  | { ok: false; lift: DayLiftChoice; groupedIn: string };

/**
 * `choice` with `lift` picked: the day's own occurrence of it where one is in no group, or else,
 * where the day doesn't have it, the lift added for today. Where every occurrence the day has is in
 * a group already, it is refused: adding it for today would make another occurrence, not the one
 * the lifter means.
 */
export function pickLift(
  choice: GroupChoice,
  lift: string,
  dayLifts: readonly DayLiftChoice[],
  customLifts: readonly NamedLift[],
): PickResult {
  const matches = dayLifts.filter((l) => sameLift(l.lift, lift, customLifts));
  const free = matches.find((l) => l.groupedIn === undefined);
  if (free) {
    return { ok: true, choice: choice.chosen.includes(free.key) ? choice : { ...choice, chosen: [...choice.chosen, free.key] } };
  }
  const grouped = matches[0];
  if (grouped?.groupedIn !== undefined) return { ok: false, lift: grouped, groupedIn: grouped.groupedIn };
  if (choice.extras.some((e) => sameLift(e, lift, customLifts))) return { ok: true, choice };
  return { ok: true, choice: { ...choice, extras: [...choice.extras, lift] } };
}

/** A saved superset's or circuit's lifts, picked in turn, and the ones refused because they are grouped already. */
export function pickSavedGroup(
  lifts: readonly { lift: string }[],
  dayLifts: readonly DayLiftChoice[],
  customLifts: readonly NamedLift[],
): { choice: GroupChoice; refused: { lift: DayLiftChoice; groupedIn: string }[] } {
  let choice: GroupChoice = { chosen: [], extras: [] };
  const refused: { lift: DayLiftChoice; groupedIn: string }[] = [];
  for (const { lift } of lifts) {
    const result = pickLift(choice, lift, dayLifts, customLifts);
    if (result.ok) choice = result.choice;
    else refused.push({ lift: result.lift, groupedIn: result.groupedIn });
  }
  return { choice, refused };
}

/** A member of a group being made, as the pairing and the writes name it. */
export interface GroupMember {
  key: string;
  lift: string;
  occurrence?: number;
}

/**
 * The group's members in the order its rounds go: the day's chosen lifts in the day's order, then
 * the lifts added for today in the order added. A lift added for today is one the day doesn't have
 * ({@link pickLift}), so it is the lift's first occurrence once added.
 */
export function groupMembers(choice: GroupChoice, dayLifts: readonly DayLiftChoice[]): GroupMember[] {
  return [
    ...dayLifts
      .filter((l) => choice.chosen.includes(l.key))
      .map(({ key, lift, occurrence }) => ({ key, lift, ...(occurrence ? { occurrence } : {}) })),
    ...choice.extras.map((lift) => ({ key: liftOccurrenceKey(lift, undefined), lift })),
  ];
}

/**
 * The logger's position showing the lift `key`: its own, or its group's. With `kind`, only a
 * position of that kind counts. -1 where none does.
 */
export function positionOfLift(
  positions: readonly LoggerPosition[],
  lifts: readonly LiftData[],
  key: string,
  kind?: LoggerPosition['kind'],
): number {
  return positions.findIndex((p) => {
    if (kind !== undefined && p.kind !== kind) return false;
    if (p.kind === 'group') return p.group.members.some((m) => occurrenceKey(m) === key);
    const lift = lifts[p.index];
    return lift !== undefined && occurrenceKey(lift) === key;
  });
}
