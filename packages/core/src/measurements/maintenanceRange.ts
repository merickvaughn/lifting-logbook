// The lifter's maintenance body-weight range (#2874, proposal
// docs/proposals/2026-12-23-maintenance-weight-range.md): the one rule the API and the settings form
// both check a range against.
import type { MaintenanceRange, WeightUnit } from '@lifting-logbook/types';
import { convertWeight } from '../utils/weightUnit';
import { getMeasurementKind } from './catalog';

const weightKind = getMeasurementKind('weight');
if (weightKind === undefined) throw new Error('The measurement catalog has no weight kind.');
/** A weigh-in's bounds, in lb as the catalog keeps them (`PUT /body-weight` applies the same). */
const WEIGH_IN_BOUNDS = weightKind.bounds;

/**
 * The edges a range may take in `unit`: a weigh-in's bounds, converted and rounded inward to
 * 2 places, so each bound the lifter is shown is itself accepted (9.08 kg, not 9.07 kg, which is
 * under 20 lb).
 */
export function maintenanceRangeLimits(unit: WeightUnit): { min: number; max: number } {
  const min = convertWeight(WEIGH_IN_BOUNDS.min, 'lbs', unit);
  const max = convertWeight(WEIGH_IN_BOUNDS.max, 'lbs', unit);
  return { min: Math.ceil(min * 100 - 1e-9) / 100, max: Math.floor(max * 100 + 1e-9) / 100 };
}

/** Why a range can't be saved, in words the lifter reads, and the edge to mark. */
export interface MaintenanceRangeProblem {
  message: string;
  edge: 'bottom' | 'top';
}

/**
 * Why `range` can't be saved, or null when it can. Each edge must be inside
 * `maintenanceRangeLimits(unit)`, and the bottom below the top.
 */
export function findMaintenanceRangeProblem(range: MaintenanceRange): MaintenanceRangeProblem | null {
  const { bottom, top, unit } = range;
  const { min, max } = maintenanceRangeLimits(unit);
  for (const [edge, value] of [
    ['bottom', bottom],
    ['top', top],
  ] as const) {
    // Written so NaN fails it too.
    if (!(value >= min && value <= max)) {
      return { message: `The ${edge} must be a weight from ${min} ${unit} to ${max} ${unit}.`, edge };
    }
  }
  if (!(bottom < top)) return { message: 'The bottom must be below the top.', edge: 'bottom' };
  return null;
}
