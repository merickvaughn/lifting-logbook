import { isIsoDate } from '@lifting-logbook/core';

/** `YYYY-MM-DD` as `Nov 18, 2026`; it lives in core so the import preview's labels share it (#3373). */
export { formatDay } from '@lifting-logbook/core';

/**
 * True for a real calendar day written `YYYY-MM-DD`, from the year 1000 on. A date field holds
 * `0002-01-01` part-way through typing a year, and that isn't a day anyone means.
 */
export function isIsoDay(s: string | undefined): s is string {
  return !!s && s >= '1000' && isIsoDate(s);
}
