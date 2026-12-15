import type { UserWorkoutSchedule } from '@lifting-logbook/types';

const DAY_NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

/** A YYYY-MM-DD day as "Mon, Dec 14", read in UTC so it never shifts a day. */
export function formatDay(isoDate: string): string {
  return new Date(`${isoDate}T00:00:00Z`).toLocaleDateString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
}

/** A workout schedule in a line: "Mon / Wed / Fri", or each week of a rotating one. */
export function formatSchedule(schedule: UserWorkoutSchedule): string {
  if (schedule.type === 'fixed' && schedule.days) {
    return schedule.days.map((d) => DAY_NAMES[d]).join(' / ');
  }
  if (schedule.type === 'rotating' && schedule.weeks) {
    return schedule.weeks
      .map((week, i) => `Week ${i + 1}: ${week.map((d) => DAY_NAMES[d]).join('/')}`)
      .join(' · ');
  }
  return 'Custom schedule';
}
