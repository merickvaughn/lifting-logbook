import { withMacrocycleLength } from '@lifting-logbook/core';
import type { LiftingProgramSpecResponse, MacrocycleDashboardResponse } from '@lifting-logbook/types';
import { buildWorkoutDays, workoutDateResolver } from '@lifting-logbook/view-models';

/** A workout of the current macrocycle a non-cycle workout can move into (#2790). */
export interface AttachTarget {
  workoutNum: number;
  week: number;
  /** YYYY-MM-DD, as the Macrocycle Dashboard dates it. */
  date: string;
  /** Skipped: moving a workout into it clears the skip. */
  skipped: boolean;
}

/** What a non-cycle workout's page needs to offer Add to macrocycle. */
export interface AttachOffer {
  program: string;
  macrocycleNum: number;
  macrocycleId: string;
  /** YYYY-MM-DD: a workout before it can't move in. */
  startDate: string;
  targets: AttachTarget[];
}

/**
 * The current macrocycle's workouts with no sets logged, in order, each dated as the Macrocycle
 * Dashboard dates it: the only ones the API lets a non-cycle workout move into.
 */
export function attachTargets(
  program: string,
  specs: LiftingProgramSpecResponse[],
  dashboard: MacrocycleDashboardResponse,
): AttachTarget[] {
  const done = new Set(dashboard.completedWorkoutNums ?? []);
  const skipped = new Set(dashboard.skippedWorkoutNums ?? []);
  const dateOf = workoutDateResolver(dashboard);
  // As this macrocycle runs it, with any length chosen for it (#2675).
  return buildWorkoutDays(withMacrocycleLength(specs, dashboard.lengthWeeks), dashboard.macrocycleStartDate, program)
    .filter((day) => !done.has(day.workoutNum))
    .map((day) => ({ workoutNum: day.workoutNum, week: day.week, date: dateOf(day), skipped: skipped.has(day.workoutNum) }));
}

/**
 * The workout to offer first: the one dated the non-cycle workout's day, else the last one dated
 * before it, else the first. So a lifter catching a macrocycle up on past training is offered the
 * workout that day stood for.
 */
export function suggestedTarget(targets: readonly AttachTarget[], date: string): AttachTarget | undefined {
  return (
    targets.find((t) => t.date === date) ??
    [...targets].reverse().find((t) => t.date < date) ??
    targets[0]
  );
}
