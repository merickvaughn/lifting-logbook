import { LiftingProgramSpec, LiftRecord, TrainingMax, updateMaxes, UpdateMaxesOptions } from "@src/core";

// A bodyweight lift's max and plan are in total load: body weight plus added load. A set logged in
// the workout logger stores the added load alone and the body weight it subtracted
// (`loggedBodyWeight`); one imported from a sheet stores the total. updateMaxes reads each in total
// load (#1613).

const row = (lift: string, fields: Partial<LiftingProgramSpec> = {}): LiftingProgramSpec => ({
  week: 1,
  offset: 0,
  lift,
  increment: 5,
  order: 1,
  sets: 3,
  reps: 8,
  amrap: false,
  warmUpPct: "",
  wtDecrementPct: 0,
  activation: "",
  ...fields,
});
const max = (lift: string, weight: number): TrainingMax => ({ lift, weight, dateUpdated: new Date("2026-01-01") });
const set = (lift: string, weight: number, reps: number, fields: Partial<LiftRecord> = {}): LiftRecord => ({
  program: "Custom",
  macrocycleNum: 1,
  workoutNum: 1,
  date: new Date("2026-02-02"),
  lift,
  setNum: 1,
  weight,
  reps,
  notes: "",
  loggedBodyWeight: 180,
  ...fields,
});
const OPTIONS: UpdateMaxesOptions = {
  program: "Custom",
  liftOverrides: new Map(),
  modificationModes: new Map(),
  modificationMaxes: [],
};
const dipsMax = (records: LiftRecord[], spec = [row("Dips")]) => updateMaxes(spec, [max("Dips", 200)], records, OPTIONS);

describe("updateMaxes: bodyweight lifts (#1613)", () => {
  it("progresses from the added load plus the body weight the logger subtracted", () => {
    // 30 + 180 = 210, at target, so 210 + 5.
    const result = dipsMax([set("Dips", 30, 8)]);
    expect(result.maxes).toEqual([{ lift: "Dips", weight: 215, dateUpdated: new Date("2026-02-02") }]);
    expect(result.flagged).toEqual([]);
    expect(result.skipped).toEqual([]);
  });

  it("drops the float noise of a body weight entered in kg", () => {
    // 81.646627 kg converts to 180.0000009 lbs; 30 + that rounds to 210, as a display weight does.
    const result = dipsMax([set("Dips", 30, 8, { loggedBodyWeight: 81.646627 / 0.45359237 })]);
    expect(result.maxes[0]?.weight).toBe(215);
  });

  it("reads a set with no body weight, as an import stores one, as the total load", () => {
    const { loggedBodyWeight: _, ...imported } = set("Dips", 210, 8);
    const result = dipsMax([imported]);
    expect(result.maxes[0]?.weight).toBe(215);
    expect(result.skipped).toEqual([]);
  });

  it("reads a test week's attempt in total load", () => {
    const spec = [row("Dips", { weekType: "test", sets: 1, reps: 1 })];
    expect(dipsMax([set("Dips", 45, 1)], spec).maxes[0]?.weight).toBe(225);
  });

  it("reads an own modification max's set in total load too", () => {
    const result = updateMaxes([row("Dips")], [max("Dips", 200)], [set("Dips", 30, 8, { modifications: ["m1"] })], {
      ...OPTIONS,
      modificationModes: new Map([["m1", "own"]]),
      modificationMaxes: [{ modificationId: "m1", weight: 200, dateUpdated: new Date("2026-01-01") }],
    });
    expect(result.modificationMaxes).toEqual([{ modificationId: "m1", weight: 215, dateUpdated: new Date("2026-02-02") }]);
  });
});
