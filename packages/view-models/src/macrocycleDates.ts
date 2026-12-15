import { distributeWorkouts, parseIsoDate, programWorkoutKeys, toIsoDate } from '@lifting-logbook/core';
import type {
  FocusBlockResponse,
  LiftingProgramSpecResponse,
  UserWorkoutSchedule,
} from '@lifting-logbook/types';
import { buildWorkoutDays } from './workoutPlan';

/**
 * The last workout day of a macrocycle that isn't started yet (#2318), dated as the API dates one:
 * by the lifter's training days when they have some, else by the program's own weeks. Null when the
 * program plans no workouts.
 */
export function macrocycleLastDay(
  program: string,
  spec: LiftingProgramSpecResponse[],
  schedule: UserWorkoutSchedule | null,
  startDate: string,
): string | null {
  const count = programWorkoutKeys(program, spec).length;
  const scheduled = schedule
    ? distributeWorkouts(count, schedule, parseIsoDate(startDate)).flatMap((week) => week.workouts.map(toIsoDate))
    : [];
  const days = scheduled.length > 0 ? scheduled : buildWorkoutDays(spec, startDate, program).map((day) => day.date);
  return days.reduce<string | null>((last, day) => (last === null || day > last ? day : last), null);
}

/**
 * The focus blocks that run at some point from `from` to `to`, earliest start first. With no `to`
 * (a program that plans no workouts yet), every block that hasn't ended by `from`.
 */
export function focusBlocksBetween(
  blocks: readonly FocusBlockResponse[],
  from: string,
  to: string | null,
): FocusBlockResponse[] {
  return blocks
    .filter((block) => block.rangeEnd >= from && (to === null || block.rangeStart <= to))
    .sort((a, b) =>
      a.rangeStart === b.rangeStart ? a.priority - b.priority : a.rangeStart < b.rangeStart ? -1 : 1,
    );
}
