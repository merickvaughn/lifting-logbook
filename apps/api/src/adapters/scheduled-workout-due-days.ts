import { toUTCMidnight } from '@lifting-logbook/core';
import { ScheduledWorkout } from '../ports/IMacrocycleScheduledWorkoutRepository';

/** A stored schedule row: its date, and the day it fell due if one was recorded (#2840). */
export interface StoredDueDay {
  workoutNum: number;
  scheduledDate: Date;
  /** Null or absent on a row saved before the due day was recorded: its due day is its date. */
  firstDueDate?: Date | null;
}

/**
 * The due day each row of a saved schedule records (#2840), for the workout log completion rate.
 *
 * A workout keeps the day it fell due once that day has passed, so re-dating a macrocycle or
 * changing its length after a miss can't move the miss out of the metric's window. Until then
 * its due day follows its date: a re-date before the day comes is a re-plan, not a miss. Days are
 * UTC, as the metric's are, so "passed" means before `now`'s UTC date.
 */
export function withDueDays(
  previous: readonly StoredDueDay[],
  next: readonly ScheduledWorkout[],
  now: Date,
): Array<ScheduledWorkout & { firstDueDate: Date }> {
  const today = toUTCMidnight(now).getTime();
  const passed = new Map<number, Date>();
  for (const row of previous) {
    const due = row.firstDueDate ?? row.scheduledDate;
    if (due.getTime() < today) passed.set(row.workoutNum, due);
  }
  return next.map((row) => ({ ...row, firstDueDate: passed.get(row.workoutNum) ?? row.scheduledDate }));
}
