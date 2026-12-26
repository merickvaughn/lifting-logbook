import { withMacrocycleLength } from '@lifting-logbook/core';
import type { LiftingProgramSpecResponse, MacrocycleDashboardResponse } from '@lifting-logbook/types';
import { buildWorkoutDays, workoutDateResolver } from './workoutPlan';
import { pickUpNext, workoutStatus, type WorkoutStatus } from './workoutStatus';

/** A macrocycle's workout as the dashboard dates it, and where it stands. */
export interface WorkoutAtStatus {
  workoutNum: number;
  week: number;
  /** The day it falls on: the day it was logged, else its override, else its scheduled date. */
  date: string;
  status: WorkoutStatus;
}

/** What {@link macrocycleWorkouts} reads from the macrocycle dashboard. */
export type DashboardWorkoutInputs = Pick<
  MacrocycleDashboardResponse,
  | 'program'
  | 'macrocycleStartDate'
  | 'lengthWeeks'
  | 'weeks'
  | 'dateOverrides'
  | 'loggedDates'
  | 'skippedWorkoutNums'
  | 'completedWorkoutNums'
>;

/**
 * Every workout in the current macrocycle, in order, dated and judged as the macrocycle dashboard
 * judges them (#1023, #2675): a workout with any logged set is done, a skipped one is skipped, and
 * an unlogged one is missed before `today`, else upcoming. `today` is the lifter's calendar day.
 */
export function macrocycleWorkouts(
  dashboard: DashboardWorkoutInputs,
  programSpecs: readonly LiftingProgramSpecResponse[],
  today: string,
): WorkoutAtStatus[] {
  const specs = withMacrocycleLength(programSpecs, dashboard.lengthWeeks);
  const dateOf = workoutDateResolver(dashboard);
  // An older API may leave the lists out; nothing is then done or skipped, as the dashboard reads it.
  const completed = new Set(dashboard.completedWorkoutNums ?? []);
  const skipped = new Set(dashboard.skippedWorkoutNums ?? []);
  return buildWorkoutDays(specs, dashboard.macrocycleStartDate, dashboard.program).map((day) => {
    const date = dateOf(day);
    return {
      workoutNum: day.workoutNum,
      week: day.week,
      date,
      status: workoutStatus(date, completed.has(day.workoutNum), skipped.has(day.workoutNum), today),
    };
  });
}

/**
 * The current workout (#3054): {@link pickUpNext} over {@link macrocycleWorkouts}, so the mobile
 * app opens the workout the web dashboard's Up next card offers. `undefined` with none left to log.
 */
export function currentWorkout(
  dashboard: DashboardWorkoutInputs,
  programSpecs: readonly LiftingProgramSpecResponse[],
  today: string,
): WorkoutAtStatus | undefined {
  return pickUpNext(macrocycleWorkouts(dashboard, programSpecs, today));
}
