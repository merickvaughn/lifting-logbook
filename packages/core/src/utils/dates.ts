
// The app's date helpers (#1663). A calendar day travels as an ISO date string ('YYYY-MM-DD')
// and is stored as UTC midnight on that day. Two different days get confused in this code:
// - the UTC calendar day of an instant (`toIsoDate`): right for a stored date-only value, and
//   what a server with no idea of the lifter's zone falls back on;
// - the lifter's calendar day (`calendarDayIn`, `todayIn`, `localToday`): the UTC day is the
//   next day for anyone west of UTC in the evening, so "today" has to come from a zone.

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** The UTC calendar day of `date` as `'YYYY-MM-DD'` — the day a UTC-midnight `LiftRecord.date` is for. */
export function toIsoDate(date: Date): string {
  // Throws on an invalid date, as `toISOString` does. Slices at the `T` rather than at 10
  // characters so a year past 9999 (`+010000-01-01T…`) keeps its digits; this is also the one
  // place the app formats a day from `toISOString`, which #1663's grep for `slice(0, 10)` keeps so.
  const iso = date.toISOString();
  return iso.slice(0, iso.indexOf('T'));
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * `YYYY-MM-DD` as `Nov 18, 2026`, the app's date format, without going through a time zone.
 * Anything else is shown as it is. Moved from the view-models package so the import preview's row
 * labels use it too (#3373).
 */
export function formatDay(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  const month = m ? MONTHS[Number(m[2]) - 1] : undefined;
  return m && month ? `${month} ${Number(m[3])}, ${m[1]}` : iso;
}

/**
 * True for a `'YYYY-MM-DD'` string naming a day that exists (not `'2026-02-30'`). Unlike
 * `parseIsoDate`, it accepts a year below 100, as the validators it replaced did.
 */
export function isIsoDate(value: string): boolean {
  if (!ISO_DATE.test(value)) return false;
  const day = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(day.getTime()) && toIsoDate(day) === value;
}

/** `'2026-10-01'` → UTC midnight on that day. Throws on anything else, including '2026-02-30'. */
export function parseIsoDate(iso: string): Date {
  const date = ISO_DATE.test(iso)
    ? new Date(Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10))))
    : undefined;
  // Round-tripping rejects a day the month doesn't have, which Date would roll forward, and a
  // year below 100, which `Date.UTC` reads as 19xx. The API's date params rely on the second.
  if (!date || toIsoDate(date) !== iso) throw new RangeError(`Not an ISO date: ${iso}`);
  return date;
}

/**
 * The ISO calendar day `instant` falls on in `timeZone`. UTC when the zone is missing or is
 * not one `Intl` recognises — a hand-edited or stale cookie must not take a page down.
 */
export function calendarDayIn(timeZone: string | undefined, instant: Date): string {
  if (timeZone) {
    let parts: Intl.DateTimeFormatPart[] | undefined;
    try {
      parts = new Intl.DateTimeFormat('en-US', {
        timeZone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).formatToParts(instant);
    } catch (err) {
      // An unknown zone is a RangeError; anything else is a real bug.
      if (!(err instanceof RangeError)) throw err;
    }
    if (parts) {
      const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value;
      return `${part('year')}-${part('month')}-${part('day')}`;
    }
  }
  return toIsoDate(instant);
}

/** Today's calendar day in `timeZone`, as `calendarDayIn` reads it (UTC for a missing or unknown zone). */
export function todayIn(timeZone: string | undefined, now: Date = new Date()): string {
  return calendarDayIn(timeZone, now);
}

/**
 * Today's calendar day in the host's own zone, as an ISO date: on a client, the lifter's day.
 * Clients send it as `?today=`, since the server cannot know the lifter's zone. Never call it
 * on a server, whose zone is not the lifter's: use `todayIn` with the lifter's zone there.
 */
export function localToday(now: Date = new Date()): string {
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${now.getFullYear()}-${month}-${day}`;
}

/**
 * Returns the next Monday after the given date, at least 7 days later, or the most recent occurrence of a target weekday.
 * @param prevDate Date to start from
 * @param targetWeekday Optional target weekday (0=Sunday, 1=Monday, ... 6=Saturday)
 * @returns Date object for the next Monday (at least 7 days after prevDate), or most recent target weekday if specified
 *
 * Weekdays are compared and stepped in UTC calendar days: macrocycle dates are
 * UTC midnight, so local-time weekdays are a day off on a host west of UTC (#1102).
 */
export function getNextDate(
  prevDate: Date,
  targetWeekday: number = prevDate.getUTCDay(),
  today: Date | null = null,
): Date {
  const prevDay = prevDate.getUTCDay();
  const weekday = typeof targetWeekday === "number" ? targetWeekday : prevDay;
  const now = today ? new Date(today) : new Date();
  // 1. Use today if it matches the target weekday and is at least 7 days after prevDate
  if (
    now.getUTCDay() === weekday &&
    now.getTime() - prevDate.getTime() >= 7 * 24 * 60 * 60 * 1000
  ) {
    return now;
  }
  // 2. Use the most recent occurrence of the target weekday if at least 7 days after prevDate
  const offset = (now.getUTCDay() - weekday + 7) % 7;
  const mostRecent = new Date(now);
  mostRecent.setUTCDate(now.getUTCDate() - offset);
  if (mostRecent.getTime() - prevDate.getTime() >= 7 * 24 * 60 * 60 * 1000) {
    return mostRecent;
  }
  // 3. Otherwise, find the next valid occurrence at least 7 days after prevDate
  const macrocycleDate = new Date(prevDate);
  // Find the next occurrence of the target weekday after prevDate
  const daysToNext = (weekday - prevDay + 7) % 7 || 7;
  macrocycleDate.setUTCDate(prevDate.getUTCDate() + daysToNext);
  while (macrocycleDate.getTime() - prevDate.getTime() < 7 * 24 * 60 * 60 * 1000) {
    macrocycleDate.setUTCDate(macrocycleDate.getUTCDate() + 7);
  }
  return macrocycleDate;
}
// Add days to a date in UTC
export function addDaysUTC(date: Date, days: number): Date {
  const utcDate = new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()),
  );
  utcDate.setUTCDate(utcDate.getUTCDate() + days);
  return utcDate;
}

// Adds days using local time (keeps date in local timezone)
export function addDaysLocal(date: Date, days: number): Date {
  const localDate = new Date(
    date.getFullYear(),
    date.getMonth(),
    date.getDate(),
  );
  localDate.setDate(localDate.getDate() + days);
  return localDate;
}
// Utility for consistent UTC date formatting
export function formatDateYYYYMMDD(date: string | Date): string {
  if (typeof date === "string") {
    // Accept MM/DD/YYYY or YYYY-MM-DD
    const parts = date.includes("-") ? date.split("-") : date.split("/");
    let yyyy, mm, dd;
    if (parts.length === 3) {
      if (date.includes("-")) {
        yyyy = Number(parts[0]);
        mm = Number(parts[1]);
        dd = Number(parts[2]);
      } else {
        mm = Number(parts[0]);
        dd = Number(parts[1]);
        yyyy = Number(parts[2]);
      }
      const d = new Date(Date.UTC(yyyy, mm - 1, dd));
      return `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, "0")}${String(d.getUTCDate()).padStart(2, "0")}`;
    }
  }
  // If already a Date object
  if (date instanceof Date) {
    return `${date.getUTCFullYear()}${String(date.getUTCMonth() + 1).padStart(2, "0")}${String(date.getUTCDate()).padStart(2, "0")}`;
  }
  return String(date);
}

/**
 * Parses a date string explicitly as UTC, rather than delegating to
 * `new Date(string)`'s locale-dependent behavior. Per ECMA-262, only ISO
 * 8601 date-only strings (`YYYY-MM-DD`) are spec'd to parse as UTC midnight;
 * any other shape — including this app's `M/D/YYYY` CSV/sheet cells — parses
 * at LOCAL midnight, which lands on a *different UTC calendar day* than the
 * string named on any host whose UTC offset is positive (e.g. Sydney,
 * Tokyo). Hosts behind UTC (the US, etc.) never surface this, which is why
 * it went unnoticed (issue #894).
 *
 * Recognizes the same two delimited shapes as {@link formatDateYYYYMMDD}'s
 * string branch (`M/D/YYYY` and `YYYY-MM-DD`) and constructs the date via
 * `Date.UTC` directly, so the parsed calendar day matches the string on
 * every host. `Date.UTC` silently rolls over out-of-range components (e.g.
 * month 99) rather than rejecting them, so the constructed date is checked
 * against the parsed year/month/day and discarded on any mismatch -- this
 * also catches a `YYYY/MM/DD`-ordered slash string being misread as
 * `M/D/YYYY` (the year lands somewhere implausible when read back). Falls
 * back to `new Date(value)` for any other shape (e.g. a full ISO datetime
 * string, which IS spec'd to parse unambiguously) or for a rejected
 * roundtrip, so malformed numeric input still produces `Invalid Date` rather
 * than a silently-wrong-but-valid-looking one.
 */
export function parseDateStringUTC(value: string): Date {
  const isIso = value.includes("-");
  // A sheet cell like `12/31/1969 19:00:00` carries a time part. Drop it so
  // the date is read as `M/D/YYYY` in UTC; `new Date(value)` would read it in
  // the host's time zone and can land on the neighbouring day (#1316).
  const datePart = isIso ? value : (/^\s*(\d+\/\d+\/\d+)\s+\d{1,2}:\d{2}(?::\d{2})?\s*$/.exec(value)?.[1] ?? value);
  const parts = isIso ? value.split("-") : datePart.split("/");
  if (parts.length === 3) {
    const [first, second, third] = parts;
    const yyyy = Number(isIso ? first : third);
    const mm = Number(isIso ? second : first);
    const dd = Number(isIso ? third : second);
    if (Number.isFinite(yyyy) && Number.isFinite(mm) && Number.isFinite(dd)) {
      const parsed = new Date(Date.UTC(yyyy, mm - 1, dd));
      // Round-trip check: Date.UTC rolls out-of-range components over into a
      // different, still-"valid" Date instead of rejecting them (e.g.
      // Date.UTC(9999, 98, 99) silently becomes year 10007), so confirm the
      // constructed date actually reads back as the year/month/day that was
      // parsed before trusting it.
      if (
        parsed.getUTCFullYear() === yyyy &&
        parsed.getUTCMonth() === mm - 1 &&
        parsed.getUTCDate() === dd
      ) {
        return parsed;
      }
    }
  }
  return new Date(value);
}

/**
 * Inverse of {@link formatDateYYYYMMDD}'s `Date` output: parses a compact
 * `YYYYMMDD` string (no separators) into a UTC-midnight `Date`. Returns
 * `null` for anything that isn't exactly 8 digits, so callers splitting a
 * delimited key/id apart can tell "this segment is the date" from "this
 * isn't" (see `liftRecordNaturalKey.ts`).
 */
export function parseYYYYMMDD(s: string): Date | null {
  if (!/^\d{8}$/.test(s)) return null;
  const year = Number(s.slice(0, 4));
  const month = Number(s.slice(4, 6));
  const day = Number(s.slice(6, 8));
  return new Date(Date.UTC(year, month - 1, day));
}

// Truncates a Date to UTC midnight of its own calendar day.
export function toUTCMidnight(date: Date): Date {
  return new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()),
  );
}
