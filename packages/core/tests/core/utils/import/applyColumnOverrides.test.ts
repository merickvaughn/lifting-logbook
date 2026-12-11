import {
  applyColumnOverrides,
  importFieldsForKind,
  LIFT_RECORD_OPTIONAL_HEADER_MAP,
  parseLiftingProgramSpec,
  parseLiftRecords,
  readsHeaderAs,
  validateProgramSpecImport,
} from "@src/core";
import {
  LIFT_RECORD_COMPLEX_HEADER,
  LIFT_RECORD_EXPORT_HEADERS,
  LIFT_RECORD_GROUP_HEADER,
  LIFT_RECORD_HOLDS_MAX_HEADER,
  LIFT_RECORD_LOGGED_BODY_WEIGHT_HEADER,
  LIFT_RECORD_ROUND_HEADER,
  LIFT_RECORD_SET_STYLE_HEADER,
  LIFT_RECORD_STAGES_HEADER,
} from "@src/core/csv";
import type { SpreadsheetCell } from "@src/core/models";

// A required field's Map columns row names which of the file's columns holds it, and that
// choice is sent as an override (#1442). The override is only worth sending if the renamed
// column is then the one the destination's parser reads, so these go end to end: override in,
// parsed program spec out.
describe("applyColumnOverrides: a chosen column reaches the parser", () => {
  const header = ["Offset", "Lift", "Increment", "Order", "Sets", "Reps", "AMRAP?", "Warm-Up %"];
  const specOf = (dropHeader: string, drop: SpreadsheetCell): SpreadsheetCell[][] => [
    [...header, dropHeader],
    [0, "Squat", 5, 1, 3, 5, "FALSE", "0.5", drop],
  ];

  it("reads a per-set list from a column chosen as Weight %", () => {
    const table = applyColumnOverrides(specOf("Set Weights", "1,.95,.9"), { "Set Weights": "weightPct" }, "program-spec");

    expect(table[0]).toContain("Weight %");
    expect(table[0]).not.toContain("Set Weights");

    const rows = parseLiftingProgramSpec(table);
    expect(rows).toEqual([expect.objectContaining({ weightPct: "1,.95,.9", wtDecrementPct: 0.05 })]);
    expect(validateProgramSpecImport(rows).errors).toEqual([]);
  });

  it("reads a single step from a column chosen as WT Decrement %", () => {
    const table = applyColumnOverrides(specOf("Drop", 0.05), { Drop: "wtDecrementPct" }, "program-spec");

    const rows = parseLiftingProgramSpec(table);
    expect(rows).toEqual([expect.objectContaining({ wtDecrementPct: 0.05 })]);
    expect(validateProgramSpecImport(rows).errors).toEqual([]);
  });

  // Without the rename the parser never sees the column, which is what makes a required
  // field's row worthless unless its choice is sent.
  it("leaves the spec without a decrement when the column is not renamed", () => {
    const rows = parseLiftingProgramSpec(specOf("Set Weights", "1,.95,.9"));

    expect(rows[0]).not.toHaveProperty("weightPct");
    expect(rows[0]!.wtDecrementPct).toBeNaN();
    expect(validateProgramSpecImport(rows).errors).not.toEqual([]);
  });
});

// The lift-record parser reads Complex, Round and Holds Max? by header in any file (#1494, #1578),
// so a column the lifter points at one of them has to be renamed to that header (#1591).
describe("applyColumnOverrides: optional lift-record columns", () => {
  const header = ["Program", "Cycle #", "Workout #", "Date", "Lift", "Set #", "Weight", "Reps", "Notes"];
  const table = (extra: Record<string, SpreadsheetCell>): SpreadsheetCell[][] => [
    [...header, ...Object.keys(extra)],
    ["5-3-1", 1, 1, "2026-11-26", "Barbell Row", 1, 95, 5, "", ...Object.values(extra)],
  ];

  it("stores columns chosen as complex, round and holds max as the set's", () => {
    const renamed = applyColumnOverrides(
      table({ Circuit: "Bear", Rnd: "3", "Keep Max": "TRUE" }),
      { Circuit: "complex", Rnd: "complexRound", "Keep Max": "holdsMax" },
      "lift-records",
    );

    expect(renamed[0]).toEqual([...header, "Complex", "Round", "Holds Max?"]);
    expect(parseLiftRecords(renamed)).toEqual([
      expect.objectContaining({ complex: "Bear", complexRound: 3, holdsMax: true }),
    ]);
  });

  it("reads no complex from those columns when they are not renamed", () => {
    const [record] = parseLiftRecords(table({ Circuit: "Bear", Rnd: "3" }));

    expect(record).not.toHaveProperty("complex");
    expect(record).not.toHaveProperty("complexRound");
  });

  // Choosing `— unmapped —` for a column sends it mapped to '' (#1603). The optional columns
  // are read by header in any case, so leaving the header alone would still read them.
  it("reads nothing from a column mapped to ''", () => {
    const renamed = applyColumnOverrides(
      table({ Complex: "Bear", Round: "3" }),
      { Complex: "", Round: "", Notes: "" },
      "lift-records",
    );

    expect(renamed[0]).toEqual([...header.slice(0, -1), "", "", ""]);
    const [record] = parseLiftRecords(renamed);
    // An unmapped Notes column reads as no notes, as a file without one does (#2008).
    expect(record).toEqual(expect.objectContaining({ lift: "Barbell Row", notes: "" }));
    expect(record).not.toHaveProperty("complex");
    expect(record).not.toHaveProperty("complexRound");
  });

  // The mapper reports headers trimmed, and the wizard keys overrides by that, so a file written
  // `a, b, c` has ` Wt` sent as `Wt`.
  it("renames a padded header by its trimmed text", () => {
    const [head = [], ...rows] = table({ Complex: "Bear" });
    const padded = [head.map((h) => (h === "Weight" ? " Wt" : h === "Complex" ? " Complex" : h)), ...rows];
    const renamed = applyColumnOverrides(padded, { Wt: "weight", Complex: "" }, "lift-records");

    const [record] = parseLiftRecords(renamed);
    expect(record).toEqual(expect.objectContaining({ weight: 95 }));
    expect(record).not.toHaveProperty("complex");
  });

  // The mapper and the parser name these columns from two places, so they have to agree.
  it("names each optional column as the parser and the export do", () => {
    expect(Object.keys(LIFT_RECORD_OPTIONAL_HEADER_MAP)).toEqual([
      LIFT_RECORD_COMPLEX_HEADER,
      LIFT_RECORD_ROUND_HEADER,
      LIFT_RECORD_HOLDS_MAX_HEADER,
      LIFT_RECORD_LOGGED_BODY_WEIGHT_HEADER,
      LIFT_RECORD_GROUP_HEADER,
      LIFT_RECORD_SET_STYLE_HEADER,
      LIFT_RECORD_STAGES_HEADER,
    ]);
    expect(LIFT_RECORD_EXPORT_HEADERS).toEqual(expect.arrayContaining(Object.keys(LIFT_RECORD_OPTIONAL_HEADER_MAP)));
  });
});

// The wizard offers these fields on Map columns and skips the rename for a header the parser
// already reads (#1603).
describe("importFieldsForKind and readsHeaderAs", () => {
  it("offers each kind's fields under the headers its parser reads", () => {
    expect(importFieldsForKind("training-maxes")).toEqual([
      { key: "dateUpdated", header: "Date Updated" },
      { key: "lift", header: "Lift" },
      { key: "weight", header: "Weight" },
    ]);
    expect(importFieldsForKind("strength-goals")).toEqual([]);
  });

  it("offers only fields an override can rename a column to", () => {
    for (const kind of ["lift-records", "training-maxes", "program-spec", "complexes", "custom-lifts"] as const) {
      for (const { key, header } of importFieldsForKind(kind)) {
        const [renamed] = applyColumnOverrides([["Source"], ["x"]], { Source: key }, kind);
        expect(renamed).toEqual([header]);
      }
    }
  });

  it.each([
    ["Weight", "weight", true],
    ["Cycle #", "macrocycleNum", true],
    ["Macrocycle #", "macrocycleNum", true],
    ["weight", "weight", false],
    ["Wt", "weight", false],
    ["Weight", "reps", false],
    // The parser finds the optional columns trimmed and in any case.
    ["complex", "complex", true],
    [" HOLDS MAX? ", "holdsMax", true],
    ["Rounds", "complexRound", false],
  ])("reads %s as %s as it is: %s", (header, key, expected) => {
    expect(readsHeaderAs("lift-records", header, key)).toBe(expected);
  });
});
