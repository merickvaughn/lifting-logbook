import 'server-only';

import {
  complexIdOf,
  convertWeight,
  currentMaxLookup,
  isBodyweightLift,
  lookupByLift,
  lookupLift,
  resolveProgression,
  storedLiftProgression,
} from '@lifting-logbook/core';
import type { CustomLiftResponse, LiftingProgramSpecResponse } from '@lifting-logbook/types';
import { getUserSettings } from '@/lib/active-program';
import { fetchAllLiftMetadata, fetchProgramSpec, fetchTrainingMaxes } from '@/lib/api';
import type { NonCycleMaxReset, NonCycleResetBasis } from './nonCycleMaxReset';

/**
 * What a non-cycle workout's Finish workout reads its sets against (#1719): each lift the lifter's
 * active program has a training-week row for that moves its max, and a training max. The type and
 * increment resolve as the workout logger resolves them (`resolveProgression`), from the lift's first
 * such row, whose reps are the target. A non-cycle set has no week of its own, so the first row
 * stands for the lift. A bodyweight lift is left out: this page logs no body weight to read its
 * total load by (#1608).
 *
 * Null with no active program, or when a read fails (logged), so Finish workout goes straight to
 * History.
 */
export async function loadNonCycleResetBases(
  customLifts: readonly CustomLiftResponse[],
): Promise<NonCycleMaxReset | null> {
  try {
    const settings = await getUserSettings();
    const program = settings.activeProgram;
    if (!program) return null;
    const [specs, maxes] = await Promise.all([fetchProgramSpec(program), fetchTrainingMaxes(program)]);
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
          target: row.reps,
          increment,
          loadShare: 1,
          trainingMax: convertWeight(max.weight, max.unit, 'lbs'),
          added: true,
          planned: [],
        },
      ];
    });
    return { program, lifts };
  } catch (err) {
    console.error('[NonCycleWorkoutPage] program read failed, Finish workout offers no max resets', err);
    return null;
  }
}
