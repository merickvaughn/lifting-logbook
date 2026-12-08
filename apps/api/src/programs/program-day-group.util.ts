import { NamedLift } from '@lifting-logbook/core';
import { modificationLiftId } from '../lifts/lift-modification.util';

/**
 * The key a program-day group member and a planned lift are matched by (#1743): a custom lift's
 * id, whether it is given by name or by id, or a catalog lift's id, whatever its spelling. A name
 * that is neither, such as the id of a custom lift deleted since, is its own key.
 */
export function dayGroupLiftKey(lift: string, customLifts: readonly NamedLift[]): string {
  return modificationLiftId(lift, customLifts) ?? lift;
}
