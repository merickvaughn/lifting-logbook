import { parseLiftRecords } from "@src/core";
import { loadCsvFixture } from "../../../testUtils";

describe("parseLiftRecords", () => {
  // #1494: any lift-record file, not only an export, can say a set was done in a complex.
  it("reads optional Complex and Round columns from a sheet that isn't an export", () => {
    const header = ["Program", "Macrocycle #", "Workout #", "Date", "Lift", "Set #", "Weight", "Reps", "Notes", "Complex", "Round"];
    const [tagged, unrounded, plain, badRound] = parseLiftRecords([
      header,
      ["rpt", "1", "1", "10/7/2020", "Power Clean", "1", "65", "5", "", " Complex 1A ", "2"],
      ["rpt", "1", "1", "10/7/2020", "Push Press", "1", "65", "8", "", "Complex 1A", ""],
      ["rpt", "1", "1", "10/7/2020", "Squat", "1", "185", "5", "", "", ""],
      ["rpt", "1", "1", "10/7/2020", "Squat", "2", "185", "5", "", "Complex 1A", "two"],
    ]);
    expect(tagged).toMatchObject({ complex: "Complex 1A", complexRound: 2 });
    expect(unrounded).toMatchObject({ complex: "Complex 1A" });
    expect(unrounded).not.toHaveProperty("complexRound");
    expect(plain).not.toHaveProperty("complex");
    // A round that isn't a whole number from 1 reads as NaN, which validation rejects.
    expect(badRound!.complexRound).toBeNaN();
  });

  // #2008: a file with no Notes column reads every set's notes as empty, as a blank cell does.
  it("reads empty notes from a file without a Notes column", () => {
    const [row] = parseLiftRecords([
      ["Program", "Macrocycle #", "Workout #", "Date", "Lift", "Set #", "Weight", "Reps"],
      ["rpt", "1", "1", "10/7/2020", "Squat", "1", "185", "5"],
    ]);
    expect(row!.notes).toBe("");
  });

  // #1578: a set that never moves a training max, from any lift-record file.
  it("reads an optional Holds Max? column: TRUE holds, FALSE or blank moves, anything else is kept for validation", () => {
    const header = ["Program", "Macrocycle #", "Workout #", "Date", "Lift", "Set #", "Weight", "Reps", "Notes", " holds max? "];
    const rows = parseLiftRecords([
      header,
      ["rpt", "1", "1", "10/7/2020", "Squat", "1", "185", "5", "", "TRUE"],
      ["rpt", "1", "1", "10/7/2020", "Squat", "2", "185", "5", "", "true"],
      ["rpt", "1", "1", "10/7/2020", "Squat", "3", "185", "5", "", ""],
      ["rpt", "1", "1", "10/7/2020", "Squat", "4", "185", "5", "", "False"],
      ["rpt", "1", "1", "10/7/2020", "Squat", "5", "185", "5", "", "yes"],
    ]);
    expect(rows.map((r) => r.holdsMax)).toEqual([true, true, undefined, undefined, "yes"]);
  });

  it("reads no complex from a file without the columns", () => {
    const [r] = parseLiftRecords([
      ["Program", "Macrocycle #", "Workout #", "Date", "Lift", "Set #", "Weight", "Reps", "Notes"],
      ["rpt", "1", "1", "10/7/2020", "Squat", "1", "185", "5", ""],
    ]);
    expect(r).not.toHaveProperty("complex");
    expect(r).not.toHaveProperty("complexRound");
  });

  it("parses lift records from fixture data", () => {
    const data = loadCsvFixture("lift_records.csv");
    const records = parseLiftRecords(data);
    expect(Array.isArray(records)).toBe(true);
    expect(records.length).toBeGreaterThan(0);
    expect(records[0]!).toHaveProperty("program");
    expect(records[0]!).toHaveProperty("macrocycleNum");
    expect(records[0]!).toHaveProperty("workoutNum");
    expect(records[0]!).toHaveProperty("setNum");
  });

  // #1038: the column was renamed "Macrocycle #"; files exported earlier still
  // carry "Cycle #" and must keep importing.
  it.each(["Macrocycle #", "Cycle #"])("reads the macrocycle number from a %s column", (header) => {
    const data = [
      ["Program", header, "Workout #", "Date", "Lift", "Set #", "Weight", "Reps", "Notes"],
      ["5-3-1", "3", "1", "2025-12-16", "Bench P.", "1", "180", "5", ""],
    ];
    const [record] = parseLiftRecords(data);
    expect(record?.macrocycleNum).toBe(3);
  });

  // Regression for issue #884: LiftRecord.date now joins the natural key,
  // which encodes it as a UTC calendar day and reconstructs UTC midnight when
  // parsing a key/id back apart. A non-ISO date cell like "12/16/2025" parses
  // at LOCAL midnight (ECMA-262), which is only UTC midnight on a UTC host —
  // on any other host the stored date must still normalize to UTC midnight or
  // the record becomes unreachable by a later PATCH/undo.
  it("normalizes a parsed date to UTC midnight regardless of the host timezone", () => {
    const data = [
      ["Program", "Cycle #", "Workout #", "Date", "Lift", "Set #", "Weight", "Reps", "Notes"],
      ["5-3-1", "1", "1", "12/16/2025", "Bench P.", "1", "180", "5", ""],
    ];
    const [record] = parseLiftRecords(data);
    expect(record?.date.getUTCHours()).toBe(0);
    expect(record?.date.getUTCMinutes()).toBe(0);
    expect(record?.date.getUTCSeconds()).toBe(0);
    expect(record?.date.getUTCMilliseconds()).toBe(0);
  });

  // Regression for issue #894: `toUTCMidnight` alone (added by #892) only
  // guarantees the TIME component is exactly midnight -- it does not correct
  // WHICH DAY local-midnight parsing landed on. On a host whose UTC offset is
  // POSITIVE (ahead of UTC -- e.g. Auckland, Sydney, Tokyo), local midnight on
  // "12/16/2025" is actually the previous UTC calendar day, so the parsed
  // date would silently disagree with the CSV cell by one day. Hosts behind
  // UTC (the US, this CI/dev machine) never surface this, which is why it
  // went unnoticed. Proving this requires an actual ahead-of-UTC process --
  // mutating `process.env.TZ` mid-test does not reliably take effect in this
  // repo's Jest/Windows setup (Jest caches host timezone data before test
  // code runs) -- see dateParsing.aheadOfUtc.test.ts, which spawns a real
  // child process with TZ set to Pacific/Auckland at launch and exercises
  // this exact fixture through the real parseLiftRecords.
});
