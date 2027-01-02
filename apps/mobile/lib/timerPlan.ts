// The timer's plan for the workout on the Workout tab (#3110), from the reads the web logger makes:
// the workout, the program's rows, the training maxes, the custom lifts, the day's focus work and
// any complexes it names. The plan itself is built in view-models (`timerPlanForWorkout`), as the
// web logger builds it, so a workout times the same on both.
//
// Its own reads rather than the Workout tab's (`loadCurrentWorkout`): the timer needs the whole
// workout, complexes and focus work included, which the tab sends to the web. It reads only when
// the lifter opens the timer, or comes back to a run they left going.
import type { ApiClient } from '@lifting-logbook/api-client';
import { complexIdOf, localToday } from '@lifting-logbook/core';
import type { TimerWorkoutKey } from '@lifting-logbook/core';
import type { FocusDayPlanResponse } from '@lifting-logbook/types';
import { isKnownFocusShape } from '@lifting-logbook/view-models/focusWorkout';
import {
  liftSpecsForWorkout,
  liftsToPlan,
  needsProgressionSettings,
  progressionPlans,
  sessionDateOf,
} from '@lifting-logbook/view-models/logger';
import { timerPlanForWorkout, type TimerWorkoutPlan } from '@lifting-logbook/view-models/timer';

/** The workout the timer runs, as the Workout tab shows it. */
export interface TimerWorkoutRef {
  program: string;
  macrocycleNum: number;
  macrocycleId?: string;
  workoutNum: number;
  unit: 'lbs' | 'kg';
  /** The day's weigh-in in lbs, or null. */
  bodyWeight: number | null;
}

/** The key a run is stored under, so a run started here carries on when the tab reads again. */
export function timerWorkoutKey(ref: Pick<TimerWorkoutRef, 'program' | 'macrocycleNum' | 'macrocycleId' | 'workoutNum'>): TimerWorkoutKey {
  return {
    program: ref.program,
    macrocycleNum: ref.macrocycleNum,
    workoutNum: ref.workoutNum,
    ...(ref.macrocycleId !== undefined && { macrocycleId: ref.macrocycleId }),
  };
}

/**
 * The day's focus work, or null: none, a failed read, or a placement or progression this build
 * doesn't know, which would otherwise throw while planning. The timer then runs the planned lifts.
 */
async function readFocus(client: ApiClient, ref: TimerWorkoutRef, today: string, date: string): Promise<FocusDayPlanResponse | null> {
  try {
    const plan = await client.fetchFocusPlan(ref.program, ref.workoutNum, today, { date });
    return plan.groups.length > 0 && isKnownFocusShape(plan) ? plan : null;
  } catch (err) {
    console.warn('[timer] focus plan read failed, timing the planned lifts only', err);
    return null;
  }
}

/** Reads and plans the timer for `ref`. A failed workout, row or max read rejects. */
export async function loadTimerPlan(client: ApiClient, ref: TimerWorkoutRef): Promise<TimerWorkoutPlan> {
  const today = localToday();
  const [workout, specs, maxes, customLifts] = await Promise.all([
    client.fetchWorkout(ref.program, ref.workoutNum),
    client.fetchProgramSpec(ref.program),
    client.fetchTrainingMaxes(ref.program),
    // Deleted lifts too, so a planned or logged one keeps its name and classification.
    client.fetchCustomLifts({ includeArchived: true }),
  ]);
  if (!workout) throw new Error(`Workout ${ref.workoutNum} was not found.`);
  const liftSpecs = liftSpecsForWorkout(workout, specs);
  const toPlan = liftsToPlan(workout, liftSpecs, today);
  const [focus, complexes, progressionSettings] = await Promise.all([
    readFocus(client, ref, today, sessionDateOf(workout)),
    // A failed read leaves each complex slot unplanned, as on the web.
    workout.lifts.some((l) => complexIdOf(l.lift) !== undefined)
      ? client.fetchBarbellComplexes().catch((err: unknown) => {
          console.warn('[timer] complexes read failed, leaving complex slots unplanned', err);
          return [];
        })
      : [],
    needsProgressionSettings(toPlan, liftSpecs)
      ? Promise.all([client.fetchUserSettings(), client.fetchAllLiftMetadata()]).then(
          ([user, liftMetadata]) => ({ user, customLifts, liftMetadata }),
          // A failed read plans without the lifter's progression settings rather than no timer.
          (err: unknown) => {
            console.warn('[timer] progression settings read failed, planning without them', err);
            return null;
          },
        )
      : null,
  ]);
  return timerPlanForWorkout({
    workout,
    specs,
    maxes,
    progressions: progressionPlans(workout, liftSpecs, maxes, toPlan, progressionSettings),
    complexes,
    unit: ref.unit,
    customLifts,
    bodyWeight: ref.bodyWeight,
    focus,
  });
}
