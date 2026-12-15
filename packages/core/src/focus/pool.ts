import type { FocusArea, FocusPoolEntry } from '@lifting-logbook/types';
import { FOCUS_AREA_MUSCLES } from '@lifting-logbook/types/values';
import { LIFT_CATALOG } from '../catalog/lifts';

/** How many lifts a new focus block's pool starts with. */
export const DEFAULT_FOCUS_POOL_SIZE = 3;

/** A pool entry with the prototype's starting prescription; the user edits it from there. */
export function defaultPoolEntry(lift: string): FocusPoolEntry {
  return {
    lift,
    include: 'auto',
    ruleLift: '',
    swapTo: '',
    sets: 3,
    repsLow: 10,
    repsHigh: 12,
    weight: 25,
    trainingMax: 40,
    percent: 65,
    rpe: 8,
  };
}

/**
 * The pool a new focus block for `area` starts with: the catalog accessory lifts that train the
 * area most specifically (#2336). A lift with fewer primary muscles outside the area comes first;
 * between two with as many, one that lists the area first; then catalog order. Also the pool an
 * auto-roll successor gets, since a new area needs new lifts (`expandRollovers`' `poolFor`).
 *
 * Timed (`manual`-progression) lifts are skipped: a pool entry's sets-and-reps-at-a-weight
 * prescription can't describe a hang or a carry. Forearms' first catalog accessories are all
 * timed (#2273).
 */
export function defaultFocusPool(area: FocusArea): FocusPoolEntry[] {
  const groups: readonly string[] = FOCUS_AREA_MUSCLES[area];
  const trainsArea = (muscle: string) => groups.includes(muscle);
  return LIFT_CATALOG.filter(
    (lift) =>
      lift.classification === 'accessory' &&
      lift.progression.type !== 'manual' &&
      lift.muscles.primary.some(trainsArea),
  )
    .map((lift) => ({
      lift,
      others: lift.muscles.primary.filter((muscle) => !trainsArea(muscle)).length,
      // 0 when the lift lists the area first, so those sort ahead.
      listedLater: lift.muscles.primary.slice(0, 1).some(trainsArea) ? 0 : 1,
    }))
    // The sort is stable, so lifts that tie keep catalog order.
    .sort((a, b) => a.others - b.others || a.listedLater - b.listedLater)
    .slice(0, DEFAULT_FOCUS_POOL_SIZE)
    .map(({ lift }) => defaultPoolEntry(lift.name));
}
