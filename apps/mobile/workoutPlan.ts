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
  statusOf,
  toCustomLiftName,
  type WorkoutLiftDetail,
  type WorkoutStatus,
} from '@lifting-logbook/view-models';
import { bodyweightLift } from '@lifting-logbook/view-models/logger';
import { phaseTag, type PhaseTagText } from '@lifting-logbook/view-models/phases';
import { withBodyweights } from '@lifting-logbook/view-models/timer';

import { programOf } from './lib/program';
import { dayBodyWeight, readComplexes } from './workout';

/** One workout as the web's workout detail page shows it (#3420). */
export interface WorkoutPlanView {
  program: string;
  macrocycleNum: number;
  workoutNum: number;
  week: number;
  /** The day of the program (`programDayNumber`); absent for a workout with no program day. */
  dayNumber?: number;
  /** The day the workout falls on (`sessionDateOf`). */
  sessionDate: string;
  /** Shown on its rescheduled day, not logged on another (#2464). */
  rescheduled: boolean;
  status: WorkoutStatus;
  /** A skipped workout's reason, when it has one. */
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
  const stretchesRead = client.fetchPhaseStretches().catch(() => null);
  // Deleted lifts too, so a planned one keeps its name and classification (#1293).
  const customLiftsRead = client.fetchCustomLifts({ includeArchived: true }).catch(() => []);
  const settings = await client.fetchUserSettings();
  const program = programOf(settings);
  const unit = settings.unit ?? DEFAULT_WEIGHT_UNIT;
  const [workout, specs, maxes, customLifts] = await Promise.all([
    client.fetchWorkout(program, workoutNum),
    client.fetchProgramSpec(program),
    client.fetchTrainingMaxes(program),
    customLiftsRead,
  ]);
  if (!workout) return null;

  const sessionDate = sessionDateOf(workout);
  const liftSpecs = liftSpecsForWorkout(workout, specs);
  const toPlan = liftsToPlan(workout, liftSpecs, today);
  const [progressionSettings, complexes, bodyWeight, stretches] = await Promise.all([
    needsProgressionSettings(toPlan, liftSpecs)
      ? client.fetchAllLiftMetadata().then(
          (liftMetadata) => ({ user: settings, customLifts, liftMetadata }),
          () => null,
        )
      : null,
    readComplexes(client, workout.lifts, undefined),
    workout.lifts.some((wl) => bodyweightLift(wl.lift, customLifts) !== undefined) ? dayBodyWeight(client, sessionDate) : null,
    stretchesRead,
  ]);
  const progressions = progressionPlans(workout, liftSpecs, maxes, toPlan, progressionSettings);
  const planned = buildLiftDetails(workout, specs, maxes, progressions, [...complexes], unit);
  const liftDetails = withBodyweights(planned, customLifts, bodyWeight);
  const dayNumber = typeof workout.offset === 'number' ? programDayNumber(specs, workout.offset) : undefined;

  return {
    program,
    macrocycleNum: workout.macrocycleNum,
    workoutNum,
    week: workout.week,
    ...(dayNumber !== undefined && { dayNumber }),
    sessionDate,
    rescheduled: workout.overrideDate === sessionDate,
    status: statusOf(workout, today),
    ...(workout.skipReason && { skipReason: workout.skipReason }),
    unit,
    liftDetails,
    liftName: plannedLiftName(liftDetails, customLifts.map(toCustomLiftName)),
    // A lift with none logged lists its planned sets, which aren't logged ones.
    loggedSetNums: workout.lifts.map((wl) => (wl.planned ? [] : wl.sets.map((s) => s.setNum))),
    actualSets: workout.lifts.reduce((acc, wl) => acc + wl.sets.length, 0),
    phaseTag: stretches ? phaseTag(stretches, sessionDate) : null,
  };
}
