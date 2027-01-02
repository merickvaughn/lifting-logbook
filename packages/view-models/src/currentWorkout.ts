import { withMacrocycleLength } from '@lifting-logbook/core';
import type { LiftingProgramSpecResponse, MacrocycleDashboardResponse, WorkoutResponse } from '@lifting-logbook/types';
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
 * The two workouts the current one is chosen from (#3054). `lastLogged` is the last workout in the
 * macrocycle with a set logged, which the lifter may be partway through. `upNext` is
 * {@link pickUpNext} over {@link macrocycleWorkouts}, the workout the web dashboard's Up next card
 * offers. The dashboard counts a workout with any set logged as done, so `upNext` alone would move
 * on after one set. The workout read says whether `lastLogged` is under way: it is while it isn't
 * ended (#2850), the web's partly logged workout (#2797). The dashboard doesn't carry that mark,
 * so the caller reads it. Either is `undefined` when there is none.
 */
export function currentWorkoutCandidates(
  dashboard: DashboardWorkoutInputs,
  programSpecs: readonly LiftingProgramSpecResponse[],
  today: string,
  /**
   * The macrocycle's workouts, when the caller built them already (`macrocycleWorkouts`), from these
   * same `dashboard`, `programSpecs` and `today`.
   */
  workouts: readonly WorkoutAtStatus[] = macrocycleWorkouts(dashboard, programSpecs, today),
): { lastLogged?: WorkoutAtStatus; upNext?: WorkoutAtStatus } {
  const lastLogged = [...workouts].reverse().find((w) => w.status === 'completed');
  const upNext = pickUpNext(workouts);
  return { ...(lastLogged && { lastLogged }), ...(upNext && { upNext }) };
}

/**
 * Whether `lastLogged`'s workout, as read, is under way: not ended (#2850) and not skipped. The
 * Workout tab then carries on with it, and the Today tab's Up next card offers it (#3195).
 */
export function isUnderWay(workout: Pick<WorkoutResponse, 'ended' | 'skipped'> | null | undefined): boolean {
  return workout?.ended === false && !workout.skipped;
}
