import { spawnSync } from "node:child_process";
import * as path from "node:path";

/**
 * #1663: `localToday` reads the host's zone, and the other date helpers must not. Jest
 * ignores a mid-process `process.env.TZ` change on this repo's Windows setup, so each zone
 * runs in a fresh child process with TZ set at launch (tests/support/calendarDayTzChild.js).
 */
type ChildResult = {
  timezoneOffsetMinutes: number;
  localTodayEarlyUtc: string;
  localTodayLateUtc: string;
  toIsoDateEarlyUtc: string;
  toIsoDateLateUtc: string;
  todayInTokyoEarlyUtc: string;
  parsedIso: string;
};

function runInZone(tz: string): ChildResult {
  const childScript = path.join(__dirname, "..", "..", "support", "calendarDayTzChild.js");
  const result = spawnSync(process.execPath, [childScript], {
    env: { ...process.env, TZ: tz },
    encoding: "utf8",
  });
  if (result.status !== 0) {
    throw new Error(
      `calendarDayTzChild.js exited with status ${String(result.status)} in ${tz}.\n` +
        `stdout: ${result.stdout}\nstderr: ${result.stderr}`,
    );
  }
  return JSON.parse(result.stdout) as ChildResult;
}

describe.each<[string, (offset: number) => boolean, string, string]>([
  // [zone, offset check, localToday at 04:30 UTC 31 Oct, localToday at 23:30 UTC 31 Dec]
  ["America/Los_Angeles", (offset) => offset > 0, "2026-10-30", "2026-12-31"],
  ["Pacific/Auckland", (offset) => offset < 0, "2026-10-31", "2027-01-01"],
  ["UTC", (offset) => offset === 0, "2026-10-31", "2026-12-31"],
])("date helpers in a %s process", (tz, offsetMatchesZone, earlyDay, lateDay) => {
  let result: ChildResult;

  beforeAll(() => {
    result = runInZone(tz);
  });

  it("really runs in that zone", () => {
    expect(offsetMatchesZone(result.timezoneOffsetMinutes)).toBe(true);
  });

  it("gives localToday the host's own calendar day", () => {
    expect(result.localTodayEarlyUtc).toBe(earlyDay);
    expect(result.localTodayLateUtc).toBe(lateDay);
  });

  it("keeps the host zone out of toIsoDate, todayIn and parseIsoDate", () => {
    expect(result.toIsoDateEarlyUtc).toBe("2026-10-31");
    expect(result.toIsoDateLateUtc).toBe("2026-12-31");
    expect(result.todayInTokyoEarlyUtc).toBe("2026-10-31");
    expect(result.parsedIso).toBe("2026-03-08T00:00:00.000Z");
  });
});
