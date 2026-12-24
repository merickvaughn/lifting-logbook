// The lifter's maintenance body-weight range (#2874, proposal
// docs/proposals/2026-12-23-maintenance-weight-range.md): the one rule the API and the settings form
// both check a range against.
import type { MaintenanceRange } from '@lifting-logbook/types';
import { WEIGHT_UNIT_OPTIONS } from '@lifting-logbook/types/values';
import { formatWeight } from '../utils/weightUnit';
import { getMeasurementKind } from './catalog';
import { findMeasurementProblem } from './validate';

/**
 * Why `range` can't be saved, in words the lifter reads, or null when it can. Each edge takes a
 * weigh-in's bounds (the catalog's, 20 to 1000 lb, which `PUT /body-weight` applies), and the
 * bottom must be below the top.
 */
export function findMaintenanceRangeProblem(range: MaintenanceRange): string | null {
  const { bottom, top, unit } = range;
  if (!WEIGHT_UNIT_OPTIONS.includes(unit)) return `The unit must be ${WEIGHT_UNIT_OPTIONS.join(' or ')}.`;
  for (const [edge, value] of [
    ['bottom', bottom],
    ['top', top],
  ] as const) {
    if (findMeasurementProblem([{ kind: 'weight', value, unit }]) !== null) {
      const bounds = getMeasurementKind('weight')?.bounds ?? { min: 20, max: 1000 };
      return `The ${edge} must be a weight from ${formatWeight(bounds.min, 'lbs', unit)} to ${formatWeight(bounds.max, 'lbs', unit)}.`;
    }
  }
  if (!(bottom < top)) return 'The bottom must be below the top.';
  return null;
}
