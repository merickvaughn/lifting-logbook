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
export interface WorkoutVolumeSlots<Row extends VolumeDayRow = VolumeDayRow> {
  planned: VolumeSlot[];
  done: VolumeSlot[];
  /**
   * The day's lifts as its overrides leave them, in order, each with the row it plans from: a
   * replacement has its slot's row, an added lift none. For a view listing the day, so it follows
   * the same swaps the counts do.
   */
  lifts: { lift: string; row: Row | undefined }[];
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
 *
 * Overrides name lifts as they are stored (a complex row as `complex:<id>`), so they apply to the
 * rows as stored. `countAs` then names each counted lift, such as a complex by its name.
 */
export function workoutVolumeSlots<Row extends VolumeDayRow>(
  week: number,
  dayRows: readonly Row[],
  overrides: readonly LiftOverride[],
  logged: readonly LoggedSetGroup[],
  countAs: (lift: string) => string = (lift) => lift,
): WorkoutVolumeSlots<Row> {
  const applied = applyLiftOverrides(
    dayRows.map(({ lift }) => lift),
    overrides,
  );
  const rows = plannedLiftRows(dayRows, applied.planned);
  const lifts = applied.planned.map(({ lift }, i) => ({ lift, row: rows[i] }));
  const planned = lifts.flatMap(({ lift, row }) => {
    const sets = row?.sets ?? 0;
    return sets > 0 ? [{ week, lift: countAs(lift), sets }] : [];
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
    if (inComplex) return [{ week, lift: countAs(lift), sets }];
    const key = liftOccurrenceKey(lift, occurrence);
    if (applied.removed.has(key) || removedById.has(key)) return [];
    const to = applied.renamed.get(key)?.to ?? renamedById.get(key)?.to;
    return [{ week, lift: countAs(to?.lift ?? lift), sets }];
  });

  return { planned, done, lifts };
}
