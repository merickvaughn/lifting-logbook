import {
  AppliedLiftOverrides,
  LiftingProgramSpec,
  LiftOverride,
  MacrocycleDashboard,
  programLengthWeeks,
  resolveDayPrescriptions,
  specRowsForWorkoutDay,
} from '@lifting-logbook/core';
import { RepositoryBundle } from '../ports/factory';
import { ScheduledWorkout } from '../ports/IMacrocycleScheduledWorkoutRepository';
import { dashboardOrNull, nextMacrocycleNumber } from './macrocycle-history.util';
import { workoutKeyForWorkoutNum } from './mappers';
import { InvalidRequestError } from '../ports/errors';

/**
 * The program's current macrocycle dashboard or, before one exists, the number the first
 * live macrocycle will take, which is the macrocycle a program's workout routes address until
 * it is initialized. That's 1 for a program with no history, and the number past any
 * imported or legacy macrocycle otherwise, so workout and focus routes never read or write
 * imported history (ADR-042).
 */
export async function currentMacrocycleOrFirst(
  repos: Pick<RepositoryBundle, 'macrocycle' | 'macrocycleDashboard'>,
  program: string,
): Promise<MacrocycleDashboard | { macrocycleNum: number }> {
  const dashboard = await dashboardOrNull(repos, program);
  return dashboard ?? { macrocycleNum: await nextMacrocycleNumber(repos, program, null) };
}

export interface WorkoutDay extends AppliedLiftOverrides {
  /** The workout's program day, or undefined for a scheduled workout past the program's end. */
  workoutKey: ReturnType<typeof workoutKeyForWorkoutNum>;
  week: number;
  /** The spec rows of the workout's own program day. */
  dayRows: LiftingProgramSpec[];
}

/**
 * The workout's program day and that day's spec rows (none for a workout past the program's
 * end): what {@link resolveWorkoutDay} plans from, and what an add's occurrence is numbered
 * against (#1109), so the two count the same list.
 */
export function workoutDayRows(
  program: string,
  workoutNum: number,
  spec: LiftingProgramSpec[],
): { workoutKey: ReturnType<typeof workoutKeyForWorkoutNum>; dayRows: LiftingProgramSpec[] } {
  const workoutKey = workoutKeyForWorkoutNum(spec, workoutNum, program);
  const dayRows = workoutKey ? specRowsForWorkoutDay(spec, workoutKey.week, workoutKey.offset) : [];
  return { workoutKey, dayRows };
}

/**
 * Resolves a workout to its program day and planned lifts — the derivation the workout
 * page and a workout's focus plan must share, so focus overlap is judged against the lifts
 * the page lists.
 *
 * The workout's day is its (week, offset) key: `workoutKeyForWorkoutNum` tiles the stored
 * block to the program's canonical length and indexes the global workoutNum into the
 * ordered workout days (#680, #740). A schedule only dates the days, so a scheduled row
 * never gives a workout its week (#1023), except for a row past the program's last day,
 * whose own week is the only one it has: it has no day, and so plans no lifts. Anything
 * else past the program's canonical length is a 400.
 *
 * Planned lifts are the day's spec lifts (#1014), a lift the day plans twice listed
 * twice (#1027), after the workout's lift overrides, as `resolveDayPrescriptions`
 * applies them for progression too.
 */
export function resolveWorkoutDay(
  program: string,
  workoutNum: number,
  spec: LiftingProgramSpec[],
  scheduledWorkouts: readonly ScheduledWorkout[],
  liftOverrides: readonly LiftOverride[],
): WorkoutDay {
  const { workoutKey, dayRows } = workoutDayRows(program, workoutNum, spec);
  const week = workoutKey?.week ?? scheduledWorkouts.find((s) => s.workoutNum === workoutNum)?.weekNum;
  if (week === undefined) {
    throw new InvalidRequestError(
      `workoutNum ${workoutNum} exceeds the program's ${programLengthWeeks(program, spec)}-week schedule`,
    );
  }
  const { planned, renamed, removed, combined, duplicates } = resolveDayPrescriptions(dayRows, liftOverrides);
  return { workoutKey, week, dayRows, planned, renamed, removed, combined, duplicates };
}
