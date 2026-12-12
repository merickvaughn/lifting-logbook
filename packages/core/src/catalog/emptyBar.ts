import type { WeightUnit } from '@lifting-logbook/types';
import { complexIdOf } from '../services/maxes/complexMax';
import { convertWeight } from '../utils/weightUnit';
import { builtInLiftFor } from './builtInLift';

/** The empty bar in each unit (#2094): a 45 lb bar, or a 20 kg one. */
export const EMPTY_BAR: Readonly<Record<WeightUnit, number>> = { lbs: 45, kg: 20 };

/**
 * Whether a planned set of `lift` is loaded on a barbell (#2094): a complex, which runs its lifts
 * with one bar, or a catalog lift marked `barbell`. A custom lift has no equipment on record, so
 * it isn't.
 */
export function isBarbellLift(lift: string): boolean {
  return complexIdOf(lift) !== undefined || builtInLiftFor(lift)?.barbell === true;
}

/**
 * A planned barbell weight in lbs, the storage unit, raised to the empty bar in the lifter's
 * `unit` when it is under it (#2094). A weight of 0 stays 0: it means nothing is planned, as for a
 * lift with no training max.
 */
export function atLeastEmptyBar(weight: number, unit: WeightUnit): number {
  if (weight <= 0) return weight;
  return Math.max(weight, convertWeight(EMPTY_BAR[unit], unit, 'lbs'));
}
