/**
 * The cookie the browser records its IANA time zone in (`TimeZoneCookie`), so the server
 * can work out the user's calendar day (`getUserToday`, #1072). Shared by both halves, and
 * kept out of the server-only module so the client component can import it.
 */
export const TIME_ZONE_COOKIE = 'tz';

// The calendar-day helpers live in core's date module, shared with mobile (#1663).
export { calendarDayIn, localToday } from '@lifting-logbook/core';
