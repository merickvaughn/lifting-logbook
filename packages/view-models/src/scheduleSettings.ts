/**
 * Settings → Schedule's rules, shared by web's `ScheduleForm` and the mobile Schedule screen
 * (#3375). Days are numbered from Monday, 0 to 6.
 */

import type { RedateMacrocycleResponse, UserWorkoutSchedule } from '@lifting-logbook/types';

/** A day as `Nov 18, 2026`, for the mobile re-date message (`./days` is in no entry point). */
export { formatDay } from './days';

export const SCHEDULE_DAY_LABELS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;

/** The most rotating weeks the form offers. */
export const MAX_ROTATING_WEEKS = 8;

export type ScheduleMode = 'none' | 'fixed' | 'rotating';

export interface ScheduleDraft {
  mode: ScheduleMode;
  fixedDays: number[];
  rotatingWeeks: number[][];
}

/** The form's state for a stored schedule; rotating starts with one empty week. */
export function scheduleDraft(schedule: UserWorkoutSchedule | null): ScheduleDraft {
  if (!schedule) return { mode: 'none', fixedDays: [], rotatingWeeks: [[]] };
  if (schedule.type === 'fixed') {
    return { mode: 'fixed', fixedDays: schedule.days ?? [], rotatingWeeks: [[]] };
  }
  return {
    mode: 'rotating',
    fixedDays: [],
    rotatingWeeks: schedule.weeks?.length ? schedule.weeks : [[]],
  };
}

/** The days with `day` ticked or unticked, kept in order. */
export function toggleScheduleDay(days: number[], day: number): number[] {
  return days.includes(day)
    ? days.filter((d) => d !== day).sort((a, b) => a - b)
    : [...days, day].sort((a, b) => a - b);
}

/** What a save sends for the draft's mode; `null` is no schedule. */
export function schedulePayload(draft: ScheduleDraft): UserWorkoutSchedule | null {
  if (draft.mode === 'none') return null;
  if (draft.mode === 'fixed') return { type: 'fixed', days: draft.fixedDays };
  return { type: 'rotating', weeks: draft.rotatingWeeks };
}

/** Why the schedule can't be saved, or null when it can. */
export function scheduleError(payload: UserWorkoutSchedule | null): string | null {
  if (payload === null) return null;
  if (payload.type === 'fixed') {
    return !payload.days || payload.days.length === 0 ? 'Pick at least one day.' : null;
  }
  return !payload.weeks || payload.weeks.some((w) => w.length === 0)
    ? 'Each week must have at least one day.'
    : null;
}

/**
 * What re-dating the current macrocycle did (#1032), in the lifter's words. `formatDay` writes the
 * first re-dated day, so each app keeps its own date style.
 */
export function redateMessage(result: RedateMacrocycleResponse, formatDay: (isoDate: string) => string): string {
  if (result.macrocycleNum === null) return 'You have no current macrocycle, so there was nothing to re-date.';
  if (!result.scheduled) {
    if (result.kept === 0) return 'Your current macrocycle is no longer scheduled.';
    return (
      `The workouts left in your current macrocycle are no longer scheduled. The ${result.kept} ` +
      `you've logged or skipped keep their scheduled dates, so the macrocycle still lists them by ` +
      `those dates.`
    );
  }
  if (result.redated === 0 || result.firstDate === null) {
    return 'Every workout in your current macrocycle is logged, skipped or rescheduled, so none were re-dated.';
  }
  const workouts = result.redated === 1 ? '1 workout' : `${result.redated} workouts`;
  return `Re-dated ${workouts} in your current macrocycle, starting ${formatDay(result.firstDate)}.`;
}
