import {
  LiftingProgramSpec,
  LiftRecord,
  parseLiftRecords,
  TrainingMax,
  updateMaxes,
  UpdateMaxesOptions,
  validateLiftImport,
} from "@src/core";
import {
  LIFT_RECORD_EXPORT_HEADERS,
  LIFT_RECORD_LOGGED_BODY_WEIGHT_HEADER,
  parseCsvText,
  serializeCsvText,
  serializeLiftRecords,
} from "@src/core/csv";

// A bodyweight set logged in the workout logger stores the added load and the body weight it
// subtracted (#1613). lift-records.csv carries that body weight in `Logged Body Weight`, so an
// export and re-import reads the set at the same total load (#1643). A file without the column,
// such as one exported before it existed or a lifter's own sheet, reads every weight as the whole
// load, as it did before.

const DATE = new Date("2026-02-02T00:00:00.000Z");
const set = (weight: number, fields: Partial<LiftRecord> = {}): LiftRecord => ({
  program: "Custom",
  macrocycleNum: 1,
  workoutNum: 1,
  date: DATE,
  lift: "Dips",
  setNum: 1,
  weight,
  reps: 8,
  notes: "",
  ...fields,
});
const exportRow = (r: LiftRecord) => ({ ...r, occurrence: r.occurrence ?? 0, modifications: r.modifications ?? [] });
const SPEC: LiftingProgramSpec[] = [
  {
    week: 1,
    offset: 0,
    lift: "Dips",
    increment: 5,
    order: 1,
    sets: 3,
    reps: 8,
    amrap: false,
    warmUpPct: "",
    wtDecrementPct: 0,
    activation: "",
  },
];
const MAXES: TrainingMax[] = [{ lift: "Dips", weight: 200, dateUpdated: new Date("2026-01-01") }];
const OPTIONS: UpdateMaxesOptions = {
  program: "Custom",
  liftOverrides: new Map(),
  modificationModes: new Map(),
  modificationMaxes: [],
};
const dipsMax = (records: LiftRecord[]) => updateMaxes(SPEC, MAXES, records, OPTIONS).maxes;

/** Reads a CSV as the importer does: parse, then validate against a slot map naming the lift. */
function reimport(csv: string, assign: boolean): LiftRecord[] {
  const parsed = parseLiftRecords(parseCsvText(csv), { assign });
  const { valid, errors } = validateLiftImport(parsed, { Dips: "Dips" }, { assign });
  expect(errors).toEqual([]);
  return valid;
}

describe("lift-records.csv keeps a bodyweight set's unit (#1643)", () => {
  it.each([false, true])("reads an exported added-load set at the total it was logged at (assign: %s)", (assign) => {
    const logged = set(30, { loggedBodyWeight: 180 });
    const csv = serializeLiftRecords([exportRow(logged)]);
    const [header = [], row = []] = parseCsvText(csv);
    expect(row[header.indexOf(LIFT_RECORD_LOGGED_BODY_WEIGHT_HEADER)]).toBe("180");

    const imported = reimport(csv, assign);
    expect(imported).toEqual([expect.objectContaining({ weight: 30, loggedBodyWeight: 180 })]);
    // 30 + 180 = 210 at target, so 215 either way: the import reads as the logged set did.
    expect(dipsMax(imported)).toEqual(dipsMax([logged]));
    expect(dipsMax(imported)[0]?.weight).toBe(215);
  });

  it("keeps a body weight entered in kg exactly, float noise included", () => {
    const loggedBodyWeight = 81.646627 / 0.45359237;
    const [imported] = reimport(serializeLiftRecords([exportRow(set(30, { loggedBodyWeight }))]), true);
    expect(imported?.loggedBodyWeight).toBe(loggedBodyWeight);
  });

  it("writes a whole-load set's cell empty, which reads back as the whole load", () => {
    const csv = serializeLiftRecords([exportRow(set(210))]);
    const [header = [], row = []] = parseCsvText(csv);
    expect(row[header.indexOf(LIFT_RECORD_LOGGED_BODY_WEIGHT_HEADER)]).toBe("");
    const imported = reimport(csv, true);
    expect(imported).toHaveLength(1);
    expect(imported[0]).not.toHaveProperty("loggedBodyWeight");
    expect(dipsMax(imported)[0]?.weight).toBe(215);
  });

  it("reads a file from before the column every set as the whole load", () => {
    // The export as it was before #1643: every column before Logged Body Weight, and none after.
    const before = LIFT_RECORD_EXPORT_HEADERS.slice(0, LIFT_RECORD_EXPORT_HEADERS.indexOf(LIFT_RECORD_LOGGED_BODY_WEIGHT_HEADER));
    const csv = serializeCsvText([
      before,
      ["Custom", 1, 1, DATE, "Dips", 1, 210, 8, "", 0, "", "", "", "", ""],
      ["Custom", 1, 1, DATE, "Dips", 2, 30, 8, "", 0, "", "", "", "", ""],
    ]);
    const imported = reimport(csv, true);
    expect(imported.map((r) => r.weight)).toEqual([210, 30]);
    for (const r of imported) expect(r).not.toHaveProperty("loggedBodyWeight");
    // The 30 lb set reads as a 30 lb total, as any whole-load set does, not as 30 added to 180.
    const thirty = imported.filter((r) => r.setNum === 2);
    expect(dipsMax(thirty)).toEqual(dipsMax([set(30)]));
    expect(dipsMax(thirty)).not.toEqual(dipsMax([set(30, { loggedBodyWeight: 180 })]));
  });

  it("rejects a cell that isn't a number from 0, and reads a padded header in any case", () => {
    const header = ["Program", "Macrocycle #", "Workout #", "Date", "Lift", "Set #", "Weight", "Reps", "Notes", " logged body weight "];
    const parsed = parseLiftRecords([
      header,
      ["Custom", "1", "1", "2/2/2026", "Dips", "1", "30", "8", "", "180"],
      ["Custom", "1", "1", "2/2/2026", "Dips", "2", "30", "8", "", "heavy"],
      ["Custom", "1", "1", "2/2/2026", "Dips", "3", "30", "8", "", "-5"],
      ["Custom", "1", "1", "2/2/2026", "Dips", "4", "210", "8", "", " "],
    ]);
    expect(parsed.map((r) => r.loggedBodyWeight)).toEqual([180, NaN, -5, undefined]);
    const { errors } = validateLiftImport(parsed, { Dips: "Dips" });
    expect(errors.map((e) => [e.row, e.field, e.code])).toEqual([
      [2, "loggedBodyWeight", "logged-body-weight-invalid"],
      [3, "loggedBodyWeight", "logged-body-weight-invalid"],
    ]);
  });
});
