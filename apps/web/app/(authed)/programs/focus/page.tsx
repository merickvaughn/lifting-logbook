import { complexIdOf, withMacrocycleLength } from '@lifting-logbook/core';
import type { FocusArea } from '@lifting-logbook/types';
import { FOCUS_AREAS } from '@lifting-logbook/types/values';
import {
  fetchCustomLifts,
  fetchMacrocycleDashboard,
  fetchProgramSpec,
} from '@/lib/api';
import { getActiveProgram } from '@/lib/active-program';
import { loadOwnedEquipment } from '@/lib/loadOwnedEquipment';
import { getDefaultWeightIncrement, getPhaseSuggestionDays, getPreferredUnit } from '@/lib/preferences';
import { loadVolumeResolvers } from '@/lib/volumeResolvers';
import { buildWorkoutDays, workoutDateResolver, type FocusWeekWorkout } from '@lifting-logbook/view-models';
import FocusSetup from './FocusSetup';
import type { Metadata } from 'next';
import { pageTitle } from '@/lib/page-title';

export const metadata: Metadata = { title: pageTitle('Focus work') };

/**
 * Focus work setup (#1057). The program context — its lifts and the current macrocycle's
 * workouts — loads here; the focus blocks themselves load in the browser, because their
 * status depends on the user's calendar day. `?area=` (#2276) fills in a new block for that
 * area, which saves only when the lifter presses Save; an unknown area is ignored.
 */
export default async function FocusPage({
  searchParams,
}: {
  searchParams: Promise<{ block?: string | string[]; area?: string | string[] }>;
}) {
  const { block, area } = await searchParams;
  const prefillArea = FOCUS_AREAS.find((a): a is FocusArea => a === area);
  const program = await getActiveProgram();
  const [dashboard, programSpecs, customLifts, unit, phaseSuggestionDays, owned, defaultIncrement, muscles] = await Promise.all([
    fetchMacrocycleDashboard(program),
    fetchProgramSpec(program),
    fetchCustomLifts(),
    getPreferredUnit(),
    getPhaseSuggestionDays(),
    loadOwnedEquipment('FocusPage'),
    getDefaultWeightIncrement(),
    // The lifter's muscles, so a pool lift is judged as the workout's planner judges it (#2702).
    // Without them the catalog's muscles are used, and the loader logs why.
    loadVolumeResolvers('FocusPage'),
  ]);
  // As the current macrocycle runs it, with any length chosen for it (#2675).
  const specs = withMacrocycleLength(programSpecs, dashboard?.lengthWeeks);

  // A spec row can name a custom lift by its uuid; focus pools and rules name lifts.
  const nameById = new Map(customLifts.map((lift) => [lift.id, lift.name] as const));
  // A complex row (#1495) is left out: it has no training max or progression for a rule to follow.
  const programLifts = [
    ...new Set(
      specs.filter((spec) => complexIdOf(spec.lift) === undefined).map((spec) => nameById.get(spec.lift) ?? spec.lift),
    ),
  ];

  let workouts: FocusWeekWorkout[] = [];
  if (dashboard) {
    const dateOf = workoutDateResolver(dashboard);
    // Guarded like the Macrocycle Dashboard's: an older API pod during a rolling deploy can
    // omit these fields, and the page degrades to "not done" rather than failing to render.
    // Display-only, so no data-level test distinguishes it (skewed-test rule, option c).
    const done = new Set([...(dashboard.completedWorkoutNums ?? []), ...(dashboard.skippedWorkoutNums ?? [])]);
    workouts = buildWorkoutDays(specs, dashboard.macrocycleStartDate, program).map((day) => ({
      workoutNum: day.workoutNum,
      week: day.week,
      date: dateOf(day),
      done: done.has(day.workoutNum),
    }));
  }

  return (
    <FocusSetup
      program={program}
      macrocycleNum={dashboard ? dashboard.macrocycleNum : null}
      programLifts={programLifts}
      workouts={workouts}
      macrocycleStart={dashboard?.macrocycleStartDate}
      unit={unit}
      // A wave's weights round to the program's increment, as the API's plan does (#2582); the
      // API rounds to each day's first row's, and to the user's default for a program with none.
      waveIncrements={{
        plate: specs[0]?.increment ?? defaultIncrement,
        plateVaries: new Set(specs.map((row) => row.increment)).size > 1,
      }}
      phaseSuggestionDays={phaseSuggestionDays}
      requestedBlock={typeof block === 'string' ? block : undefined}
      prefillArea={prefillArea}
      owned={owned}
      customLifts={customLifts}
      muscleOverrides={muscles.overrides}
    />
  );
}
