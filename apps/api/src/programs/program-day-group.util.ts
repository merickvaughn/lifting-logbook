import { NamedLift } from '@lifting-logbook/core';
import { ProgramDayGroup, ProgramDayGroupLift } from '@lifting-logbook/types';
import { modificationLiftId } from '../lifts/lift-modification.util';

/**
 * The key a program-day group member and a planned lift are matched by (#1743): a custom lift's
 * id, whether it is given by name or by id, or a catalog lift's id, whatever its spelling. A name
 * that is neither, such as the id of a custom lift deleted since, is its own key.
 */
export function dayGroupLiftKey(lift: string, customLifts: readonly NamedLift[]): string {
  return modificationLiftId(lift, customLifts) ?? lift;
}

/**
 * The first of `lifts` that one of `groups` on day `offset` already has, or `undefined`: a lift's
 * occurrence is in one group on a day. The create route refuses such a group (409) and the
 * `day-groups.csv` import skips it (#1845).
 */
export function dayGroupOverlap(
  groups: readonly ProgramDayGroup[],
  offset: number,
  lifts: readonly ProgramDayGroupLift[],
  customLifts: readonly NamedLift[],
): ProgramDayGroupLift | undefined {
  const keyOf = (m: ProgramDayGroupLift) => `${m.occurrence ?? 0}:${dayGroupLiftKey(m.lift, customLifts)}`;
  const taken = new Set(groups.filter((g) => g.offset === offset).flatMap((g) => g.lifts).map(keyOf));
  return lifts.find((m) => taken.has(keyOf(m)));
}
