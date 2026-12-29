import { isIsoDate } from '@lifting-logbook/core';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** `YYYY-MM-DD` as `Nov 18, 2026`, without going through a time zone. Anything else is shown as it is. */
export function formatDay(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  const month = m ? MONTHS[Number(m[2]) - 1] : undefined;
  return m && month ? `${month} ${Number(m[3])}, ${m[1]}` : iso;
}

/**
 * True for a real calendar day written `YYYY-MM-DD`, from the year 1000 on. A date field holds
 * `0002-01-01` part-way through typing a year, and that isn't a day anyone means.
 */
export function isIsoDay(s: string | undefined): s is string {
  return !!s && s >= '1000' && isIsoDate(s);
}
