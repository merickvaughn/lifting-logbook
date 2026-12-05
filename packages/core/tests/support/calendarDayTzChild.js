"use strict";
/**
 * Plain-JS child-process worker for calendarDay.timezone.test.ts (#1663). The test spawns
 * this script with TZ set at launch, because a mid-process `process.env.TZ` change is
 * ignored inside a Jest worker on this repo's Windows setup (see aheadOfUtcChild.js).
 *
 * Deliberately NOT named `*.test.js`, so Jest never runs it on its own.
 */
const path = require("path");
// Registers the transpile-on-require hook and `@src/core` alias.
const { CORE_SRC } = require("./registerTsRequire");

const { localToday, toIsoDate, todayIn, parseIsoDate } = require(path.join(CORE_SRC, "utils", "dates.ts"));

// 04:30 UTC on 31 October: still 30 October in the Americas, 31 October further east.
const earlyUtc = new Date("2026-10-31T04:30:00Z");
// 23:30 UTC on 31 December: still 31 December west of UTC, already 1 January in Auckland.
const lateUtc = new Date("2026-12-31T23:30:00Z");

process.stdout.write(
  JSON.stringify({
    timezoneOffsetMinutes: new Date().getTimezoneOffset(),
    localTodayEarlyUtc: localToday(earlyUtc),
    localTodayLateUtc: localToday(lateUtc),
    // The host zone must not leak into the zone-free helpers.
    toIsoDateEarlyUtc: toIsoDate(earlyUtc),
    toIsoDateLateUtc: toIsoDate(lateUtc),
    todayInTokyoEarlyUtc: todayIn("Asia/Tokyo", earlyUtc),
    parsedIso: parseIsoDate("2026-03-08").toISOString(),
  }),
);
