import type { ApiClient } from '@lifting-logbook/api-client';
import { localToday } from '@lifting-logbook/core';
import type { WeightUnit } from '@lifting-logbook/types';
import { DEFAULT_WEIGHT_UNIT } from '@lifting-logbook/types/values';
import {
  buildLiftDetails,
  liftSpecsForWorkout,
  liftsToPlan,
  needsProgressionSettings,
  plannedLiftName,
  programDayNumber,
  progressionPlans,
  sessionDateOf,
  skipReasonText,
  statusOf,
  toCustomLiftName,
  type WorkoutLiftDetail,
  type WorkoutStatus,
} from '@lifting-logbook/view-models';
import { bodyweightLift, currentWorkoutCandidates, isUnderWay } from '@lifting-logbook/view-models/logger';
import { phaseTag, type PhaseTagText } from '@lifting-logbook/view-models/phases';
import { withBodyweights } from '@lifting-logbook/view-models/timer';

import { programOf } from './lib/program';
import { inTime } from './lib/useVolumeInputs';
import { dayBodyWeight, readComplexes } from './workout';

/** One workout as the web's workout detail page shows it (#3420). */
export interface WorkoutPlanView {
  /** The program the workout is in, which a skip writes to (#3575). */
  program: string;
  macrocycleNum: number;
  /** The macrocycle's stable id, sent with a write so the API can refuse a stale one (#1198). */
  macrocycleId?: string;
  workoutNum: number;
  week: number;
  /** The day of the program (`programDayNumber`); absent for a workout with no program day. */
  dayNumber?: number;
  /** The day the workout falls on (`sessionDateOf`). */
  sessionDate: string;
  /** Shown on its rescheduled day, not logged on another (#2464). */
  rescheduled: boolean;
  status: WorkoutStatus;
  /**
   * The workout the Workout tab opens, so the only one this screen can start logging until the tab
   * opens any workout (#3199).
   */
  current: boolean;
  /** A skipped workout's reason and note in one line (`skipReasonText`, #3489), when it has either. */
  skipReason?: string;
  unit: WeightUnit;
  /** One per workout lift, in order, planned as the web plans them (`buildLiftDetails`). */
  liftDetails: WorkoutLiftDetail[];
  /** Each lift's name as the page shows it (a custom lift's name for its id, #1780). */
  liftName: (lift: string) => string;
  /** Each of `liftDetails`' logged working sets, by set number (#2731); none for a lift still planned. */
  loggedSetNums: number[][];
  /** Every set logged on the workout. */
  actualSets: number;
  /** The lifter's diet and training phases on the workout's day (#1564); null for none or a failed read. */
  phaseTag: PhaseTagText | null;
}

/**
 * Reads one workout by its number and plans it as the web's workout detail page does
 * (`apps/web/lib/loadWorkoutPlan.ts`): the workout, the program's spec, the training maxes, each
 * lift's progression, the complexes its slots name and the day's weigh-in. `null` when the program
 * has no such workout. The load-bearing reads reject, so the screen can say so and offer to read
 * again; the custom lifts, the progression settings, the complexes, the weigh-in and the phases
 * fail on their own, as on the web: lifts show by id, plan by their rows, complex slots go
 * unplanned, a bodyweight lift says no weigh-in, and no phase tag shows.
 */
export async function loadWorkoutPlan(client: ApiClient, workoutNum: number): Promise<WorkoutPlanView | null> {
  const today = localToday();
  // Optional, so bounded as the web bounds its custom-lift read: a failed or slow read shows no
  // phase tag, or custom lifts by id, rather than holding the screen on its spinner.
  // fallback-covered-by: apps/mobile/workoutDetail.test.tsx ("shows no phase tag when the phases don't load")
  const stretchesRead = inTime(client.fetchPhaseStretches());
  // Deleted lifts too, so a planned one keeps its name and classification (#1293).
  // fallback-covered-by: apps/mobile/workoutDetail.test.tsx ("shows a custom lift by its id when the custom lifts don't load")
  const customLiftsRead = inTime(client.fetchCustomLifts({ includeArchived: true })).then((lifts) => lifts ?? []);
  const settings = await client.fetchUserSettings();
  const program = programOf(settings);
  const unit = settings.unit ?? DEFAULT_WEIGHT_UNIT;
  const [workout, specs, maxes, customLifts, dashboard] = await Promise.all([
    client.fetchWorkout(program, workoutNum),
    client.fetchProgramSpec(program),
    client.fetchTrainingMaxes(program),
    customLiftsRead,
    // Only to say whether this is the Workout tab's workout. A failed read offers no logging here;
    // the Workout tab still does.
    // fallback-covered-by: apps/mobile/workoutDetail.test.tsx ("offers no logging when it can't tell the Workout tab's workout")
    client.fetchMacrocycleDashboard(program).catch(() => null),
  ]);
  if (!workout) return null;

  const sessionDate = sessionDateOf(workout);
  const liftSpecs = liftSpecsForWorkout(workout, specs);
  const toPlan = liftsToPlan(workout, liftSpecs, today);
  // The Workout tab's workout, chosen as the tab chooses it (`loadCurrentWorkout`) and as the Today
  // tab's Up next does: the last workout with a set logged while it is under way, else Up next.
  const { lastLogged, upNext } = dashboard ? currentWorkoutCandidates(dashboard, specs, today) : {};
  const [progressionSettings, complexes, bodyWeight, stretches, lastWorkout] = await Promise.all([
    needsProgressionSettings(toPlan, liftSpecs)
      ? client.fetchAllLiftMetadata().then(
          (liftMetadata) => ({ user: settings, customLifts, liftMetadata }),
          // fallback-covered-by: apps/mobile/workoutDetail.test.tsx ("plans by the row when the lift settings don't load")
          () => null,
        )
      : null,
    // fallback-covered-by: apps/mobile/workoutDetail.test.tsx ("names a complex slot as unknown when the complexes don't load")
    readComplexes(client, workout.lifts, undefined),
    // fallback-covered-by: apps/mobile/workoutDetail.test.tsx ("says a bodyweight lift has no weigh-in when it can't be read")
    workout.lifts.some((wl) => bodyweightLift(wl.lift, customLifts) !== undefined) ? dayBodyWeight(client, sessionDate) : null,
    stretchesRead,
    // A failed read offers Up next, as the Today tab does.
    // fallback-covered-by: apps/mobile/workoutDetail.test.tsx ("takes Up next as the Workout tab's when the workout under way can't be read")
    lastLogged === undefined || lastLogged.workoutNum === workoutNum
      ? workout
      : client.fetchWorkout(program, lastLogged.workoutNum).catch(() => null),
  ]);
  const underWay = lastLogged !== undefined && isUnderWay(lastWorkout);
  const currentNum = underWay ? lastLogged.workoutNum : upNext?.workoutNum;
  const progressions = progressionPlans(workout, liftSpecs, maxes, toPlan, progressionSettings);
  const planned = buildLiftDetails(workout, specs, maxes, progressions, [...complexes], unit);
  const liftDetails = withBodyweights(planned, customLifts, bodyWeight);
  const dayNumber = typeof workout.offset === 'number' ? programDayNumber(specs, workout.offset) : undefined;
  const skipReason = skipReasonText(workout.skipReasonCode, workout.skipReason);

  return {
    program,
    macrocycleNum: workout.macrocycleNum,
    ...(workout.macrocycleId !== undefined && { macrocycleId: workout.macrocycleId }),
    workoutNum,
    week: workout.week,
    ...(dayNumber !== undefined && { dayNumber }),
    sessionDate,
    rescheduled: workout.overrideDate === sessionDate,
    status: statusOf(workout, today),
    current: currentNum === workoutNum,
    ...(skipReason && { skipReason }),
    unit,
    liftDetails,
    liftName: plannedLiftName(liftDetails, customLifts.map(toCustomLiftName)),
    // A lift with none logged lists its planned sets, which aren't logged ones.
    loggedSetNums: workout.lifts.map((wl) => (wl.planned ? [] : wl.sets.map((s) => s.setNum))),
    actualSets: workout.lifts.reduce((acc, wl) => acc + wl.sets.length, 0),
    phaseTag: stretches ? phaseTag(stretches, sessionDate) : null,
  };
}
