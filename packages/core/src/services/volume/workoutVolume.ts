import { liftIdFor } from '../../catalog/liftIdentity';
import type { LiftOverride } from '../../models/LiftOverride';
import { applyLiftOverrides, liftOccurrenceKey } from '../workout/applyLiftOverrides';
import { plannedLiftRows } from '../workout/dayPrescriptions';
import type { VolumeSlot } from './weeklySetCounts';

/** A workout day's spec row, as far as its weekly set count reads it. */
export interface VolumeDayRow {
  lift: string;
  sets: number;
}

/** The sets logged under one stored lift occurrence of a workout. */
export interface LoggedSetGroup {
  lift: string;
  /** Which occurrence of `lift` in the workout, from 0 (#1027). */
  occurrence: number;
  /** Sets logged in a barbell complex (#1496): removing the lift from the day doesn't hide them. */
  inComplex: boolean;
  sets: number;
}

/** One workout's planned and done sets, as {@link VolumeSlot}s of its week. */
export interface WorkoutVolumeSlots {
  planned: VolumeSlot[];
  done: VolumeSlot[];
}

/**
 * One workout's planned and done working sets once its lift overrides apply (#1019), resolved in one
 * pass so the two can't follow different rules for one swap (#1014):
 *
 * - a removed lift is neither planned nor done: its logged sets are hidden, as the workout page hides
 *   them, except sets logged in a complex;
 * - a replacement is planned with its slot's sets, and the sets logged under any earlier name of the
 *   slot count as done for it;
 * - an added lift plans no sets, since the day has no row for it, and counts once logged.
 *
 * `dayRows` are the day's spec rows in order (`specRowsForWorkoutDay`), `overrides` the workout's in
 * the order each was last written, as for `applyLiftOverrides`. A record stored under a lift's
 * catalog id follows its lift's swap or remove, as on the workout page (#1118).
 */
export function workoutVolumeSlots(
  week: number,
  dayRows: readonly VolumeDayRow[],
  overrides: readonly LiftOverride[],
  logged: readonly LoggedSetGroup[],
): WorkoutVolumeSlots {
  const applied = applyLiftOverrides(
    dayRows.map(({ lift }) => lift),
    overrides,
  );
  const rows = plannedLiftRows(dayRows, applied.planned);
  const planned = applied.planned.flatMap(({ lift }, i) => {
    const sets = rows[i]?.sets ?? 0;
    return sets > 0 ? [{ week, lift, sets }] : [];
  });

  const byId = <T>(entries: Iterable<[string, T]>, occurrenceOf: (value: T) => { lift: string; occurrence: number }) => {
    const map = new Map<string, T>();
    for (const [, value] of entries) {
      const { lift, occurrence } = occurrenceOf(value);
      map.set(liftOccurrenceKey(liftIdFor(lift), occurrence), value);
    }
    return map;
  };
  const removedById = byId(applied.removed, (from) => from);
  const renamedById = byId(applied.renamed, ({ from }) => from);

  const done = logged.flatMap(({ lift, occurrence, inComplex, sets }) => {
    if (sets <= 0) return [];
    if (inComplex) return [{ week, lift, sets }];
    const key = liftOccurrenceKey(lift, occurrence);
    if (applied.removed.has(key) || removedById.has(key)) return [];
    const to = applied.renamed.get(key)?.to ?? renamedById.get(key)?.to;
    return [{ week, lift: to?.lift ?? lift, sets }];
  });

  return { planned, done };
}
