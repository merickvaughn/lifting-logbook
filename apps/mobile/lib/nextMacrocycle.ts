import type { ApiClient } from '@lifting-logbook/api-client';
import { localToday } from '@lifting-logbook/core';
import type { CustomProgramSummaryResponse, LiftingProgramSpecResponse, UserWorkoutSchedule, WeightUnit } from '@lifting-logbook/types';
import { DEFAULT_WEIGHT_UNIT } from '@lifting-logbook/types/values';
import type { LoggedProgress } from '@lifting-logbook/view-models';
import { buildDashboardWeeks, computeMacrocycleProgress } from '@lifting-logbook/view-models/dashboard';
import { isCustomProgramId, programChoices, type ProgramChoice } from '@lifting-logbook/view-models/userPrograms';

import { programOf } from './program';

/** What the next-macrocycle screen starts from (#3450), as the web's dashboard and start pages give it. */
export interface NextMacrocycleStart {
  /** The active program: its macrocycle in progress, if any, is the one that ends. */
  fromProgram: string;
  /** The macrocycle in progress, which Start ends; null when none is. */
  endingMacrocycleNum: number | null;
  /** Its logged and planned workouts, said in the warning. */
  progress?: LoggedProgress;
  /** The days its workouts were logged on, for the overlap notice (#2807). */
  loggedDates: string[];
  /** How many training maxes the active program has, said when none is in progress. */
  maxCount: number;
  /** The catalog's programs and the active one; the Program step adds the custom ones. */
  programs: ProgramChoice[];
  /** Whether `programs` already holds the custom ones, so the Program step needn't read them again. */
  customLoaded: boolean;
  /** The active program's plan, or null when its read failed and no macrocycle needed it. */
  spec: LiftingProgramSpecResponse[] | null;
  schedule: UserWorkoutSchedule | null;
  unit: WeightUnit;
  /** The lifter's local date: the start date's default. */
  today: string;
}

/**
 * Reads what the next-macrocycle screen needs, as the web's pages read it: with a macrocycle in
 * progress, the dashboard page's (`[macrocycleNum]/page.tsx`); with none, the start page's
 * (`macrocycle/page.tsx`), which sends a lifter with no training maxes to onboarding, so this
 * answers `'no-maxes'`. A custom active program is named from the custom programs; as on the
 * web, a failed read of those only leaves it called "Custom program", and the Program step reads
 * them again. The plan is read alongside: with a macrocycle in progress its progress needs it, so a
 * failure rejects; with none, the form reads it again and offers Try again. Any other failed read
 * rejects, and the screen offers to read again.
 */
export async function loadNextMacrocycleStart(client: ApiClient): Promise<NextMacrocycleStart | 'no-maxes'> {
  const today = localToday();
  const settings = await client.fetchUserSettings();
  const fromProgram = programOf(settings);
  const readCustom = isCustomProgramId(fromProgram);
  const [dashboard, maxes, custom, specRead] = await Promise.all([
    client.fetchMacrocycleDashboard(fromProgram),
    client.fetchTrainingMaxes(fromProgram),
    readCustom
      ? client.fetchCustomPrograms().catch((err: unknown) => {
          console.warn('[macrocycle] fetchCustomPrograms failed', err);
          return null;
        })
      : Promise.resolve<CustomProgramSummaryResponse[] | null>(null),
    client.fetchProgramSpec(fromProgram).then(
      (data) => ({ data, err: null as unknown }),
      (err: unknown) => ({ data: null, err }),
    ),
  ]);
  const base = {
    fromProgram,
    maxCount: maxes.length,
    programs: programChoices(custom ?? [], fromProgram),
    customLoaded: readCustom && custom !== null,
    spec: specRead.data,
    schedule: settings.workoutSchedule ?? null,
    unit: settings.unit ?? DEFAULT_WEIGHT_UNIT,
    today,
  };
  if (!dashboard) {
    if (maxes.length === 0) return 'no-maxes';
    if (specRead.data === null) console.warn('[macrocycle] program spec read failed', { program: fromProgram }, specRead.err);
    return { ...base, endingMacrocycleNum: null, loggedDates: [] };
  }
  if (specRead.data === null) throw specRead.err;
  const spec = specRead.data;
  // The progress counts each workout's status, which needs no complexes or custom lifts.
  const { weeks } = buildDashboardWeeks({ dashboard, programSpecs: spec, maxes, complexes: [], customLifts: [], unit: base.unit, today });
  const { completedWorkouts, totalWorkouts } = computeMacrocycleProgress(weeks);
  return {
    ...base,
    endingMacrocycleNum: dashboard.macrocycleNum,
    progress: { completed: completedWorkouts, total: totalWorkouts },
    loggedDates: Object.values(dashboard.loggedDates ?? {}),
  };
}
