import type { LengthUnit, WeightUnit } from '@lifting-logbook/types';
import { MID_THIGH_DISTANCE_LIMITS, resolveLengthUnit } from '@lifting-logbook/types/values';

import { convertMeasurement } from './measurements';

/**
 * The Units settings' rules, the same on web and mobile (#3179): the length unit follows the
 * weight unit until the lifter picks one (#1866), and the mid-thigh distance is shown and entered
 * in the length unit but stored in cm (#2272).
 */

/**
 * The length unit the form shows after the weight unit changes to `next`. A length unit the
 * lifter picked in the form stays; otherwise it follows the weight unit (inches with lbs,
 * centimetres with kg), or goes back to the saved one when the weight unit goes back.
 */
export function lengthUnitAfterWeightChange(
  next: WeightUnit,
  current: LengthUnit,
  saved: { unit: WeightUnit; lengthUnit: LengthUnit },
  lengthPicked: boolean,
): LengthUnit {
  if (lengthPicked) return current;
  return next === saved.unit ? saved.lengthUnit : resolveLengthUnit(null, next);
}

/**
 * The settings write for Save: the weight unit, and the length unit only when it or the weight
 * unit changed, so a length unit the lifter never chose keeps following the weight unit.
 */
export function unitsUpdate(
  unit: WeightUnit,
  lengthUnit: LengthUnit,
  saved: { unit: WeightUnit; lengthUnit: LengthUnit },
): { unit: WeightUnit; lengthUnit?: LengthUnit } {
  return lengthUnit !== saved.lengthUnit || unit !== saved.unit ? { unit, lengthUnit } : { unit };
}

/** A mid-thigh distance in cm, shown in `unit` to a tenth, as the Measurements tab shows lengths. */
export function midThighShown(cm: number, unit: LengthUnit): number {
  return Math.round(convertMeasurement(cm, 'cm', unit) * 10) / 10;
}

/** The API's limits in `unit`, rounded inward to a tenth so any value between them is allowed. */
export function midThighBounds(unit: LengthUnit): { min: number; max: number } {
  return {
    min: Math.ceil(convertMeasurement(MID_THIGH_DISTANCE_LIMITS.MIN_CM, 'cm', unit) * 10) / 10,
    max: Math.floor(convertMeasurement(MID_THIGH_DISTANCE_LIMITS.MAX_CM, 'cm', unit) * 10) / 10,
  };
}

/**
 * The typed distance as cm to save, to a hundredth, or what to tell the lifter when it isn't a
 * number within the limits.
 */
export function parseMidThighDistance(text: string, unit: LengthUnit): { cm: number } | { error: string } {
  const { min, max } = midThighBounds(unit);
  const shown = Number(text);
  if (text.trim() === '' || !Number.isFinite(shown) || shown < min || shown > max) {
    return { error: `Enter a distance from ${min} to ${max} ${unit}.` };
  }
  const cm = unit === 'cm' ? shown : shown * 2.54;
  return { cm: Math.round(cm * 100) / 100 };
}
