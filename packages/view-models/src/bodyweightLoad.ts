import type { WeightUnit } from '@lifting-logbook/types';
import { formatWeight, roundToDisplay } from '@lifting-logbook/core';

/**
 * A logged set's total load (#2975). The logger stores a bodyweight lift's set as the added load
 * with the body weight it subtracted (`loggedBodyWeight`, #1613), so its total is the two together.
 * A set with no `loggedBodyWeight` (an import, or a lift with no body-weight component) stores its
 * whole load. Read the same way as `updateMaxes` reads it, so no weigh-in is looked up.
 */
export function loggedTotalLoad(record: { weight: number; loggedBodyWeight?: number }): number {
  return record.loggedBodyWeight === undefined ? record.weight : roundToDisplay(record.weight + record.loggedBodyWeight);
}

/**
 * The note shown under a bodyweight lift's total load (#2975): the load added to the body weight,
 * or "body weight only" when nothing is added.
 */
export function addedLoadNote(added: number, unit: WeightUnit): string {
  return added > 0 ? `+${formatWeight(added, 'lbs', unit)} added` : 'body weight only';
}
