// The schedule line is shared with the phone's switch (#3151).
export { formatSchedule } from '@lifting-logbook/view-models/programBrowse';

/** A YYYY-MM-DD day as "Mon, Dec 14", read in UTC so it never shifts a day. */
export function formatDay(isoDate: string): string {
  return new Date(`${isoDate}T00:00:00Z`).toLocaleDateString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
}
