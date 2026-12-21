import { parseLiftingProgramSpec, validateProgramSpecImport } from "@src/core";
import type { SpreadsheetCell } from "@src/core/models";
import { loadCsvFixture } from "../../../testUtils";

describe("parseLiftingProgramSpec", () => {
  it("parses rpt_program_spec.csv to array of LiftingProgramSpec objects", () => {
    const data = loadCsvFixture("rpt_program_spec.csv");
    const result = parseLiftingProgramSpec(data);
    expect(Array.isArray(result)).toBe(true);
    expect(result.length).toBeGreaterThan(0);
    expect(result[0]!).toHaveProperty("offset");
    expect(result[0]!).toHaveProperty("lift");
    expect(result[0]!).toHaveProperty("increment");
    expect(result[0]!).toHaveProperty("order");
    expect(result[0]!).toHaveProperty("sets");
    expect(result[0]!).toHaveProperty("reps");
    expect(result[0]!).toHaveProperty("amrap");
    expect(result[0]!).toHaveProperty("warmUpPct");
    expect(result[0]!).toHaveProperty("wtDecrementPct");
    expect(result[0]!).toHaveProperty("activation");
  });
});

describe("parseLiftingProgramSpec + validateProgramSpecImport: a spec with no Week column", () => {
  // The 2026 RPT_PROGRAM_SPEC header: one repeated week, so no Week column.
  const header = ["Offset", "Lift", "Increment", "Order", "Sets", "Reps", "AMRAP?", "Warm-Up %", "WT Decrement %", "Activation"];
  const data = [
    header,
    ["-1", "Squat", "5", "1", "3", "5", "FALSE", "40,60", "0.05", ""],
    ["0", "Bench Press", "5", "1", "3", "5", "TRUE", "40,60", "0.05", ""],
  ];

  it("puts every row in week 1 and validates with no errors", () => {
    const rows = parseLiftingProgramSpec(data);
    expect(rows.map((r) => r.week)).toEqual([1, 1]);
    expect(rows.map((r) => r.offset)).toEqual([-1, 0]);
    expect(validateProgramSpecImport(rows)).toEqual({ valid: rows, errors: [] });
  });

  it("keeps reading the Week column when there is one", () => {
    const rows = parseLiftingProgramSpec([["Week", ...header], ["4", ...data[1]!]]);
    expect(rows[0]!.week).toBe(4);
    expect(validateProgramSpecImport(rows).errors).toEqual([
      expect.objectContaining({ row: 1, field: "week", message: "Week must be 1, 2, or 3" }),
    ]);
  });

  // A file written `a, b, c` pads its headers; each still reads as its field (#1656).
  it("reads padded headers, Week among them, as the fields they name", () => {
    const padded = ["Week", ...header].map((h, i) => (i === 0 ? h : ` ${h}`));
    const rows = parseLiftingProgramSpec([[" Week ", ...padded.slice(1)], ["2", ...data[1]!]]);
    expect(rows[0]).toMatchObject({ week: 2, offset: -1, lift: "Squat", sets: 3, reps: 5, wtDecrementPct: 0.05 });
    expect(validateProgramSpecImport(rows).errors).toEqual([]);
  });
});

describe("parseLiftingProgramSpec: a Weight % column in place of WT Decrement %", () => {
  const header = ["Week", "Offset", "Lift", "Increment", "Order", "Sets", "Reps", "AMRAP?", "Warm-Up %", "Weight %", "Activation"];
  const specOf = (...lists: string[]) => [
    header,
    ...lists.map((l) => [1, 0, "Squat", 5, 1, 3, 5, "FALSE", "0.5", l, ""]),
  ];

  it("reads an evenly stepped list as the matching decrement", () => {
    const rows = parseLiftingProgramSpec(specOf("1,.95,.9", "1,.9", "1,.9,.8"));
    expect(rows.map((r) => r.wtDecrementPct)).toEqual([0.05, 0.1, 0.1]);
    expect(validateProgramSpecImport(rows).errors).toEqual([]);
  });

  it("gives an unevenly stepped list one row error naming the row and the field", () => {
    const rows = parseLiftingProgramSpec(specOf("1,.9", "1,.95,.8"));
    const { errors } = validateProgramSpecImport(rows);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatchObject({ row: 2, field: "weightPct" });
    expect(errors[0]!.message).toContain("Weight %");
  });
});

// `Weight %` joined the header map in #1401 so the column mapper can match it. The parser's
// generic header loop must still leave it alone: a sheet carrying both columns states its drop
// in `WT Decrement %`, and a populated `weightPct` would re-point that column's validation
// error at `weightPct` with a message about an evenly stepped list.
describe("parseLiftingProgramSpec: a sheet carrying both percent columns", () => {
  const header = ["Week", "Offset", "Lift", "Increment", "Order", "Sets", "Reps", "AMRAP?", "Warm-Up %", "WT Decrement %", "Weight %", "Activation"];
  const specOf = (decrement: SpreadsheetCell): SpreadsheetCell[][] => [
    header,
    [1, 0, "Squat", 5, 1, 3, 5, "FALSE", "0.5", decrement, "1,.8,.7", ""],
  ];

  it("takes the decrement from WT Decrement % and leaves weightPct unset", () => {
    const rows = parseLiftingProgramSpec(specOf(0.05));
    expect(rows).toEqual([expect.objectContaining({ wtDecrementPct: 0.05 })]);
    expect(rows[0]).not.toHaveProperty("weightPct");
    expect(validateProgramSpecImport(rows).errors).toEqual([]);
  });

  it("reports a bad WT Decrement % under wtDecrementPct, not weightPct", () => {
    const { errors } = validateProgramSpecImport(parseLiftingProgramSpec(specOf("n/a")));
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatchObject({ row: 1, field: "wtDecrementPct" });
  });
});

// A row's load percentage (#1526): the share of the lift's max it plans from.
// #973: the column holds a movement name or nothing, so an older export's classification is cleared.
describe("parseLiftingProgramSpec: the Activation column", () => {
  const header = ["Week", "Offset", "Lift", "Increment", "Order", "Sets", "Reps", "AMRAP?", "Warm-Up %", "WT Decrement %", "Activation"];
  const rowWith = (order: number, activation: string): SpreadsheetCell[] => [1, 0, "Squat", 5, order, 3, 5, "FALSE", "0.5", "0", activation];

  it("reads compound, isolation, none and N/A as no activation, and keeps a name as written", () => {
    const rows = parseLiftingProgramSpec([
      header,
      rowWith(1, "compound"),
      rowWith(2, "Isolation"),
      rowWith(3, "none"),
      rowWith(4, "N/A"),
      rowWith(5, " Glute Bridge "),
    ]);
    expect(rows.map((r) => r.activation)).toEqual(["", "", "", "", " Glute Bridge "]);
  });
});

describe("parseLiftingProgramSpec + validateProgramSpecImport: a Load % column", () => {
  const header = ["Week", "Offset", "Lift", "Increment", "Order", "Sets", "Reps", "AMRAP?", "Warm-Up %", "WT Decrement %", "Activation"];
  const row: SpreadsheetCell[] = [1, 0, "Squat", 5, 1, 3, 5, "FALSE", "0.5", "0", ""];
  const withLoad = (...cells: SpreadsheetCell[]): SpreadsheetCell[][] => [
    [...header, "Load %"],
    ...cells.map((cell, i) => [...row.slice(0, 4), i + 1, ...row.slice(5), cell]),
  ];

  it("reads a fraction, a sheet's percent cell, and a blank as none", () => {
    const rows = parseLiftingProgramSpec(withLoad("0.85", "70%", "", 0.5));
    expect(rows.map((r) => r.loadPct)).toEqual([0.85, 0.7, null, 0.5]);
    expect(validateProgramSpecImport(rows).errors).toEqual([]);
  });

  it("leaves it out for a sheet with no Load % column, so an import keeps the stored value", () => {
    const [parsed] = parseLiftingProgramSpec([header, row]);
    expect(parsed).not.toHaveProperty("loadPct");
  });

  it("rejects below 1%, more than the whole max, and text, naming the row and field", () => {
    const rows = parseLiftingProgramSpec(withLoad("0.005", "85", "heavy", "1"));
    const { errors, valid } = validateProgramSpecImport(rows);
    expect(errors.map((e) => [e.row, e.field, e.code])).toEqual([
      [1, "loadPct", "load-pct-invalid"],
      [2, "loadPct", "load-pct-invalid"],
      [3, "loadPct", "load-pct-invalid"],
    ]);
    expect(valid.map((r) => r.loadPct)).toEqual([1]);
  });
});

// A row that doesn't move the lift's max (#1527).
describe("parseLiftingProgramSpec + validateProgramSpecImport: a Holds Max? column", () => {
  const header = ["Week", "Offset", "Lift", "Increment", "Order", "Sets", "Reps", "AMRAP?", "Warm-Up %", "WT Decrement %", "Activation"];
  const row: SpreadsheetCell[] = [1, 0, "Squat", 5, 1, 3, 5, "FALSE", "0.5", "0", ""];
  const withHolds = (...cells: SpreadsheetCell[]): SpreadsheetCell[][] => [
    [...header, "Holds Max?"],
    ...cells.map((cell, i) => [...row.slice(0, 4), i + 1, ...row.slice(5), cell]),
  ];

  it("reads TRUE and FALSE in any case, a sheet's boolean cell, and a blank as none", () => {
    const rows = parseLiftingProgramSpec(withHolds("TRUE", "false", "", true));
    expect(rows.map((r) => r.holdsMax)).toEqual([true, false, null, true]);
    expect(validateProgramSpecImport(rows).errors).toEqual([]);
  });

  it("leaves it out for a sheet with no Holds Max? column, so an import keeps the stored value", () => {
    const [parsed] = parseLiftingProgramSpec([header, row]);
    expect(parsed).not.toHaveProperty("holdsMax");
  });

  it("rejects anything else, naming the row and field", () => {
    const rows = parseLiftingProgramSpec(withHolds("yes", "TRUE"));
    const { errors, valid } = validateProgramSpecImport(rows);
    expect(errors.map((e) => [e.row, e.field, e.code])).toEqual([[1, "holdsMax", "holds-max-invalid"]]);
    expect(valid.map((r) => r.holdsMax)).toEqual([true]);
  });
});

// A row whose sets climb, and its per-set rep targets (#1819).
describe("parseLiftingProgramSpec + validateProgramSpecImport: Ascending? and Set Reps columns", () => {
  const header = ["Week", "Offset", "Lift", "Increment", "Order", "Sets", "Reps", "AMRAP?", "Warm-Up %", "WT Decrement %", "Activation"];
  const row: SpreadsheetCell[] = [1, 0, "Squat", 5, 1, 3, 1, "TRUE", "0.5", "0.1", ""];
  const withCells = (...cells: [ascending: SpreadsheetCell, setReps: SpreadsheetCell][]): SpreadsheetCell[][] => [
    [...header, "Ascending?", "Set Reps"],
    ...cells.map((pair, i) => [...row.slice(0, 4), i + 1, ...row.slice(5), ...pair]),
  ];

  it("reads TRUE and FALSE in any case, a list of reps, and blanks as none", () => {
    const rows = parseLiftingProgramSpec(withCells(["TRUE", "5,3,1"], ["false", " 5 , 5 , 5 "], ["", ""]));
    expect(rows.map((r) => [r.ascending, r.setReps])).toEqual([
      [true, [5, 3, 1]],
      [false, [5, 5, 5]],
      [null, null],
    ]);
    expect(validateProgramSpecImport(rows).errors).toEqual([]);
  });

  it("leaves both out for a sheet with neither column, so an import keeps the stored values", () => {
    const [parsed] = parseLiftingProgramSpec([header, row]);
    expect(parsed).not.toHaveProperty("ascending");
    expect(parsed).not.toHaveProperty("setReps");
  });

  it("rejects an Ascending? that isn't TRUE or FALSE, and Set Reps that aren't one whole number per set", () => {
    const rows = parseLiftingProgramSpec(
      withCells(["up", ""], ["", "5,3"], ["", "5,3,x"], ["", "5,0,1"], ["", "5,3.5,1"], ["", "20,21,1"], ["TRUE", "5,3,1"]),
    );
    const { errors, valid } = validateProgramSpecImport(rows);
    expect(errors.map((e) => [e.row, e.field, e.code])).toEqual([
      [1, "ascending", "ascending-invalid"],
      [2, "setReps", "set-reps-invalid"],
      [3, "setReps", "set-reps-invalid"],
      [4, "setReps", "set-reps-invalid"],
      [5, "setReps", "set-reps-invalid"],
      // Above the 20 the program editor's API accepts.
      [6, "setReps", "set-reps-invalid"],
    ]);
    expect(valid.map((r) => r.setReps)).toEqual([[5, 3, 1]]);
  });
});

// A superset or circuit planned in a program: rows of one day with one group letter (#1739).
describe("parseLiftingProgramSpec + validateProgramSpecImport: a Group column", () => {
  const header = ["Week", "Offset", "Lift", "Increment", "Order", "Sets", "Reps", "AMRAP?", "Warm-Up %", "WT Decrement %", "Activation"];
  const row: SpreadsheetCell[] = [1, 0, "Squat", 5, 1, 3, 5, "FALSE", "0.5", "0", ""];
  const withGroup = (...cells: SpreadsheetCell[]): SpreadsheetCell[][] => [
    [...header, "Group"],
    ...cells.map((cell, i) => [...row.slice(0, 4), i + 1, ...row.slice(5), cell]),
  ];

  it("reads one letter in either case, trimmed, as uppercase, and a blank as none", () => {
    const rows = parseLiftingProgramSpec(withGroup(" a ", "A", "", "b", "B"));
    expect(rows.map((r) => r.group)).toEqual(["A", "A", null, "B", "B"]);
    expect(validateProgramSpecImport(rows).errors).toEqual([]);
  });

  it("leaves it out for a sheet with no Group column, so an import keeps the stored value", () => {
    const [parsed] = parseLiftingProgramSpec([header, row]);
    expect(parsed).not.toHaveProperty("group");
  });

  it("rejects anything but one letter, naming the row and field", () => {
    const rows = parseLiftingProgramSpec(withGroup("AB", "1", "A", "a"));
    const { errors, valid } = validateProgramSpecImport(rows);
    expect(errors.map((e) => [e.row, e.field, e.code])).toEqual([
      [1, "group", "group-invalid"],
      [2, "group", "group-invalid"],
    ]);
    expect(valid.map((r) => r.group)).toEqual(["A", "A"]);
  });

  it("rejects a group with one row on its day, naming the day", () => {
    const rows = parseLiftingProgramSpec(withGroup("A", "A", "B"));
    const { errors, valid } = validateProgramSpecImport(rows);
    expect(errors).toEqual([
      {
        row: 3,
        field: "group",
        code: "group-too-small",
        message:
          "Week 1, offset 0: group B has only one lift. A group needs two or more: two make a superset, three or more a circuit.",
      },
    ]);
    expect(valid.map((r) => r.group)).toEqual(["A", "A"]);
  });
});

// A group timed by a cap or a round every interval (#2064), the same on each of its rows.
describe("parseLiftingProgramSpec + validateProgramSpecImport: a Group Timing column", () => {
  const header = ["Week", "Offset", "Lift", "Increment", "Order", "Sets", "Reps", "AMRAP?", "Warm-Up %", "WT Decrement %", "Activation"];
  const row: SpreadsheetCell[] = [1, 0, "Squat", 5, 1, 3, 5, "FALSE", "0.5", "0", ""];
  const withTiming = (...cells: [SpreadsheetCell, SpreadsheetCell][]): SpreadsheetCell[][] => [
    [...header, "Group", "Group Timing"],
    ...cells.map(([group, timing], i) => [...row.slice(0, 4), i + 1, ...row.slice(5), group, timing]),
  ];
  const codes = (table: SpreadsheetCell[][]) =>
    validateProgramSpecImport(parseLiftingProgramSpec(table)).errors.map((e) => [e.row, e.field, e.code]);

  it("reads cap 15m, cap 90s and every 60s x10, in any case and spacing, and a blank as none", () => {
    const rows = parseLiftingProgramSpec(
      withTiming(["A", "cap 15m"], ["A", " CAP 15M "], ["B", "cap 90s"], ["B", "cap 90s"], ["C", "every 60s x10"], ["C", "Every 60 s x 10"], ["D", ""], ["D", ""]),
    );
    expect(rows.map((r) => r.groupTiming)).toEqual([
      { kind: "cap", seconds: 900 },
      { kind: "cap", seconds: 900 },
      { kind: "cap", seconds: 90 },
      { kind: "cap", seconds: 90 },
      { kind: "interval", seconds: 60, rounds: 10 },
      { kind: "interval", seconds: 60, rounds: 10 },
      null,
      null,
    ]);
    expect(validateProgramSpecImport(rows).errors).toEqual([]);
  });

  // #2150: a work/rest timing, on one lift alone or on a group; a lone cap or interval stays refused.
  it("reads 20s on 10s off x8 on a lone row and on a group, and still refuses a lone cap", () => {
    const tabata = { kind: "workrest", workSeconds: 20, restSeconds: 10, rounds: 8 };
    const rows = parseLiftingProgramSpec(withTiming(["A", "20s on 10s off x8"], ["B", "30s on 15s off x6"], ["B", "30s on 15s off x6"]));
    expect(rows.map((r) => r.groupTiming)).toEqual([tabata, { ...tabata, workSeconds: 30, restSeconds: 15, rounds: 6 }, { ...tabata, workSeconds: 30, restSeconds: 15, rounds: 6 }]);
    expect(validateProgramSpecImport(rows).errors).toEqual([]);
    expect(codes(withTiming(["A", "cap 15m"]))).toEqual([[1, "group", "group-too-small"]]);
    expect(codes(withTiming(["A", "20s on 0s off x8"]))).toEqual([[1, "groupTiming", "group-timing-invalid"]]);
  });

  it("leaves it out for a sheet with no Group Timing column, so an import keeps the stored value", () => {
    const [parsed] = parseLiftingProgramSpec([header, row]);
    expect(parsed).not.toHaveProperty("groupTiming");
  });

  it("refuses text that isn't a timing, and a timing out of bounds, naming the row and field", () => {
    expect(
      codes(withTiming(["A", "15 minutes"], ["A", "15 minutes"], ["B", "cap 30s"], ["B", "cap 30s"], ["C", "cap 61m"], ["C", "cap 61m"])),
    ).toEqual([
      [1, "groupTiming", "group-timing-invalid"],
      [2, "groupTiming", "group-timing-invalid"],
      [3, "groupTiming", "group-timing-invalid"],
      [4, "groupTiming", "group-timing-invalid"],
      [5, "groupTiming", "group-timing-invalid"],
      [6, "groupTiming", "group-timing-invalid"],
    ]);
    // The interval and its rounds take the complex limits: 600 seconds and 25 rounds.
    expect(codes(withTiming(["A", "every 601s x10"], ["A", "every 600s x10"], ["B", "every 60s x26"], ["B", "every 60s x25"]))).toEqual([
      [1, "groupTiming", "group-timing-invalid"],
      [3, "groupTiming", "group-timing-invalid"],
    ]);
    const [bounds] = validateProgramSpecImport(parseLiftingProgramSpec(withTiming(["A", "cap 61m"], ["A", "cap 61m"]))).errors;
    expect(bounds?.message).toBe("A group's time cap runs from 1 to 60 minutes");
  });

  it("refuses a timing on a row with no Group", () => {
    const { errors, valid } = validateProgramSpecImport(parseLiftingProgramSpec(withTiming(["", "cap 15m"], ["A", ""], ["A", ""])));
    expect(errors).toEqual([
      {
        row: 1,
        field: "groupTiming",
        code: "group-timing-no-group",
        message: "Week 1, offset 0: a row with a Group Timing needs a Group, as a timing belongs to a group.",
      },
    ]);
    expect(valid).toHaveLength(2);
  });

  it("refuses a group whose rows disagree, including a row that leaves it blank", () => {
    expect(codes(withTiming(["A", "cap 15m"], ["A", "cap 10m"], ["B", "every 60s x10"], ["B", ""]))).toEqual([
      [2, "groupTiming", "group-timing-mismatch"],
      [4, "groupTiming", "group-timing-mismatch"],
    ]);
    // cap 15m and cap 900s are one timing.
    expect(codes(withTiming(["A", "cap 15m"], ["A", "cap 900s"]))).toEqual([]);
  });

  // With no Group column each row keeps its stored group, which only the check against the stored
  // rows sees, so the file alone doesn't refuse a timing as having no group.
  it("leaves a sheet with Group Timing but no Group column to the stored-rows check", () => {
    const table: SpreadsheetCell[][] = [
      [...header, "Group Timing"],
      [...row, "cap 15m"],
      [...row.slice(0, 4), 2, ...row.slice(5), "cap 15m"],
    ];
    const parsed = parseLiftingProgramSpec(table);
    expect(parsed[0]).not.toHaveProperty("group");
    expect(validateProgramSpecImport(parsed).errors).toEqual([]);
  });
});

// A drop or rest-pause set planned on a row's last working set, in six columns (#1740).
describe("parseLiftingProgramSpec + validateProgramSpecImport: the last-set columns", () => {
  const header = ["Week", "Offset", "Lift", "Increment", "Order", "Sets", "Reps", "AMRAP?", "Warm-Up %", "WT Decrement %", "Activation"];
  const row: SpreadsheetCell[] = [1, 0, "Squat", 5, 1, 3, 5, "FALSE", "0.5", "0", ""];
  const LAST_SET = ["Last Set", "Stages", "Stage Reps", "Drop %", "Stage Rest", "Stage Rule"];
  const withLastSet = (...plans: SpreadsheetCell[][]): SpreadsheetCell[][] => [
    [...header, ...LAST_SET],
    ...plans.map((cells, i) => [...row.slice(0, 4), i + 1, ...row.slice(5), ...cells]),
  ];

  it("reads a drop and a rest-pause plan, defaulting a blank rule and rest, and six blank cells as none", () => {
    const rows = parseLiftingProgramSpec(
      withLastSet(["drop", "2", "8", "20", "", "all"], ["Rest-Pause", "3", "", "", "", ""], ["", "", "", "", "", ""]),
    );
    expect(rows.map((r) => r.lastSet)).toEqual([
      { style: "drop", stages: 2, reps: 8, dropPct: 20, rule: "all" },
      { style: "rest_pause", stages: 3, reps: null, restSeconds: 15, rule: "first" },
      null,
    ]);
    expect(validateProgramSpecImport(rows).errors).toEqual([]);
  });

  it("leaves it out for a sheet with no Last Set column, so an import keeps the stored plan", () => {
    const [parsed] = parseLiftingProgramSpec([header, row]);
    expect(parsed).not.toHaveProperty("lastSet");
  });

  it("refuses a plan with a missing or contradictory field, naming the row, the column and why", () => {
    const rows = parseLiftingProgramSpec(
      withLastSet(
        ["drop", "", "8", "20", "", ""], // no Stages
        ["rest-pause", "2", "", "10", "", ""], // a Drop % on a rest-pause
        ["drop", "2", "", "20", "15", ""], // a Stage Rest on a drop
        ["drop", "2", "", "20", "", "most"], // a rule it doesn't know
        ["", "2", "", "", "", ""], // a blank Last Set beside a filled cell
        ["drop", "1", "", "10", "", "first"], // a whole plan
      ),
    );
    const { errors, valid } = validateProgramSpecImport(rows);
    expect(errors).toEqual([
      { row: 1, field: "lastSetStages", code: "last-set-invalid", message: "Stages must be a whole number from 1 to 10." },
      {
        row: 2,
        field: "lastSetDropPct",
        code: "last-set-invalid",
        message: "A rest-pause set has no Drop %: its stages keep the set's weight.",
      },
      {
        row: 3,
        field: "lastSetRestSeconds",
        code: "last-set-invalid",
        message: "A drop set has no Stage Rest: its drops follow with no rest.",
      },
      { row: 4, field: "lastSetRule", code: "last-set-invalid", message: "Stage Rule must be first or all." },
      {
        row: 5,
        field: "lastSetStyle",
        code: "last-set-invalid",
        message: "Last Set is blank, so Stages must be blank too.",
      },
    ]);
    expect(valid.map((r) => r.lastSet)).toEqual([{ style: "drop", stages: 1, reps: null, dropPct: 10, rule: "first" }]);
  });

  it("checks a plan the rows carry from elsewhere, not only the parser's", () => {
    const { errors } = validateProgramSpecImport(
      parseLiftingProgramSpec([header, row]).map((r) => ({ ...r, lastSet: { style: "drop", stages: 2, reps: null, rule: "first" } })),
    );
    expect(errors.map((e) => [e.field, e.code])).toEqual([["lastSetDropPct", "last-set-invalid"]]);
  });

  // A complex round is one weight for every lift and can't have stages, so its row can't plan any.
  it("refuses a plan on a complex row, and takes a complex row with none", () => {
    const rows = parseLiftingProgramSpec(withLastSet(["drop", "2", "", "20", "", ""], ["", "", "", "", "", ""])).map(
      (r) => ({ ...r, lift: "complex:c1" }),
    );
    const { errors, valid } = validateProgramSpecImport(rows);
    expect(errors).toEqual([
      {
        row: 1,
        field: "lastSetStyle",
        code: "last-set-invalid",
        message: "A complex can't plan a last set: a complex round is one weight for every lift, with no stages.",
      },
    ]);
    expect(valid.map((r) => r.lastSet)).toEqual([null]);
  });
});
