'use server';

import {
  complexIdOf,
  convertWeight,
  currentMaxLookup,
  isBodyweightLift,
  lookupByLift,
  lookupLift,
  resolveProgression,
  setRepsTarget,
  storedLiftProgression,
  topSetNum,
} from '@lifting-logbook/core';
import type { LiftingProgramSpecResponse } from '@lifting-logbook/types';
import type { NonCycleMaxReset, NonCycleResetBasis } from '@lifting-logbook/view-models';
import { getUserSettings } from '@/lib/active-program';
import { fetchAllLiftMetadata, fetchCustomLifts, fetchProgramSpec, fetchTrainingMaxes } from '@/lib/api';

/**
 * What a non-cycle workout's Finish workout reads its sets against (#1719), read when Finish is
 * pressed so the maxes are the ones Yes would replace: each lift the lifter's active program has a
 * training-week row for that moves its max, and a training max. The type and increment resolve as
 * the workout logger resolves them (`resolveProgression`), from the lift's first such row, whose reps
 * are the target. A non-cycle set has no week of its own, so the first row stands for the lift. A
 * bodyweight lift is left out: the page logs no body weight to read its total load by (#1608). The
 * lifter's custom lifts come back too, by id and name, for matching sets stored under them.
 *
 * Null with no active program, so Finish goes straight to History. This reads the setting itself
 * rather than `getActiveProgram`, which falls back to the default program for the page's reference
 * line: Finish writes a max only into a program the lifter has active. A failed read throws, and the
 * page says so and lets Finish be tried again.
 */
export async function readNonCycleMaxReset(): Promise<NonCycleMaxReset | null> {
  const settings = await getUserSettings();
  const program = settings.activeProgram;
  if (!program) return null;
  const [specs, maxes, customLifts] = await Promise.all([
    fetchProgramSpec(program),
    fetchTrainingMaxes(program),
    fetchCustomLifts(),
  ]);
  const rows = new Map<string, LiftingProgramSpecResponse>();
  for (const row of [...specs].sort((a, b) => a.week - b.week || a.order - b.order)) {
    if (row.weekType === undefined && row.holdsMax !== true && complexIdOf(row.lift) === undefined && !rows.has(row.lift)) {
      rows.set(row.lift, row);
    }
  }
  const metas = [...rows.values()].some((row) => !row.progression) ? await fetchAllLiftMetadata() : [];
  const metaFor = lookupByLift(metas.map((m) => [m.lift, m] as const));
  const maxFor = currentMaxLookup(maxes);
  const lifts = [...rows.values()].flatMap((row): NonCycleResetBasis[] => {
    const max = maxFor(row.lift);
    if (!max || !(max.weight > 0) || isBodyweightLift(row.lift, customLifts)) return [];
    // A custom lift named like a catalog one means the custom lift, which has no catalog default.
    const { builtIn, custom } = lookupLift(row.lift, customLifts);
    const meta = metaFor(row.lift);
    const { type, increment } = resolveProgression(
      row,
      meta && storedLiftProgression(meta),
      settings.defaultProgression,
      custom ? undefined : builtIn,
      settings.defaultWeightIncrement,
    );
    return [
      {
        lift: row.lift,
        type,
        // The top set's own target, where the row gives each set one (#1819).
        target: setRepsTarget(row, topSetNum(row)),
        increment,
        loadShare: 1,
        trainingMax: convertWeight(max.weight, max.unit, 'lbs'),
        added: true,
        planned: [],
        since: max.dateUpdated,
      },
    ];
  });
  return { program, lifts, customLifts: customLifts.map(({ id, name }) => ({ id, name })) };
}
