import {
  validateTrainingMaxImport,
  validateStrengthGoalImport,
  validateProgramSpecImport,
} from "@src/core";
import type {
  StrengthGoalEntry,
  TrainingMax,
  LiftingProgramSpec,
} from "@src/core";

describe("validateTrainingMaxImport", () => {
  const tm = (over: Partial<TrainingMax> = {}): TrainingMax => ({
    dateUpdated: new Date("2026-01-01"),
    lift: "Squat",
    weight: 300,
    ...over,
  });

  it("accepts valid rows and resolves lift names via the slot map", () => {
    const { valid, errors } = validateTrainingMaxImport([tm({ lift: "Bench P." })]);
    expect(errors).toHaveLength(0);
    expect(valid[0]!.lift).toBe("bench-press");
  });

  it("collects errors for a NaN weight and invalid date", () => {
    const { valid, errors } = validateTrainingMaxImport([
      tm({ weight: NaN }),
      tm({ dateUpdated: new Date("nope") }),
    ]);
    expect(valid).toHaveLength(0);
    expect(errors.map((e) => e.field)).toEqual(["weight", "dateUpdated"]);
  });
});

describe("validateStrengthGoalImport", () => {
  const goal = (over: Partial<StrengthGoalEntry> = {}): StrengthGoalEntry => ({
    lift: "Squat",
    goalType: "absolute",
    target: 405,
    unit: "lbs",
    updatedAt: new Date("2026-01-01"),
    ...over,
  });

  it("accepts a valid absolute goal", () => {
    const { valid, errors } = validateStrengthGoalImport([goal()]);
    expect(errors).toHaveLength(0);
    expect(valid).toHaveLength(1);
  });

  it("requires a ratio for relative goals and a numeric target for absolute", () => {
    const relativeNoRatio: StrengthGoalEntry = {
      lift: "Squat",
      goalType: "relative",
      unit: "lbs",
      updatedAt: new Date("2026-01-01"),
    };
    const absoluteNoTarget: StrengthGoalEntry = {
      lift: "Bench",
      goalType: "absolute",
      unit: "lbs",
      updatedAt: new Date("2026-01-01"),
    };
    const { errors } = validateStrengthGoalImport([relativeNoRatio, absoluteNoTarget]);
    expect(errors.map((e) => e.field)).toEqual(["ratio", "target"]);
  });

  it("rejects an unknown unit", () => {
    const { errors } = validateStrengthGoalImport([
      goal({ unit: "stone" as StrengthGoalEntry["unit"] }),
    ]);
    expect(errors[0]!.field).toBe("unit");
  });
});

describe("validateProgramSpecImport", () => {
  const spec = (over: Partial<LiftingProgramSpec> = {}): LiftingProgramSpec => ({
    week: 1,
    offset: 0,
    lift: "Squat",
    increment: 5,
    order: 1,
    sets: 3,
    reps: 5,
    amrap: false,
    warmUpPct: ".5",
    wtDecrementPct: 0.1,
    activation: "",
    ...over,
  });

  it("accepts a valid row", () => {
    const { valid, errors } = validateProgramSpecImport([spec()]);
    expect(errors).toHaveLength(0);
    expect(valid).toHaveLength(1);
  });

  it("rejects a row starting on with more modifications than the API allows a slot (#1931)", () => {
    const ids = (n: number) => Array.from({ length: n }, (_, i) => `mod-${i}`);
    const { valid, errors } = validateProgramSpecImport([
      spec({ modifications: ids(20) }),
      spec({ order: 2, modifications: ids(21) }),
    ]);
    expect(valid).toHaveLength(1);
    expect(errors.map((e) => [e.row, e.code])).toEqual([[2, "modifications-invalid"]]);
  });

  it("rejects an out-of-range week and a non-numeric sets value", () => {
    const { errors } = validateProgramSpecImport([
      spec({ week: 4 as LiftingProgramSpec["week"] }),
      spec({ sets: NaN }),
    ]);
    const codesByField = errors.map((e) => ({ field: e.field, code: e.code }));
    expect(codesByField).toContainEqual({ field: "week", code: "week-invalid" });
    expect(codesByField).toContainEqual({ field: "sets", code: "sets-invalid" });
  });

  // These columns are integers in the database, so a fraction must fail the row in the dry run
  // as it would the commit, not reach the write (#1160).
  it.each([
    ["offset", "offset-invalid"],
    ["order", "order-invalid"],
    ["sets", "sets-invalid"],
    ["reps", "reps-invalid"],
  ] as const)("rejects a fractional %s as a row error (#1160)", (field, code) => {
    const { valid, errors } = validateProgramSpecImport([spec(), spec({ [field]: 2.5 })]);
    expect(valid).toHaveLength(1);
    expect(errors).toEqual([{ row: 2, field, code, message: expect.stringMatching(/whole number/) }]);
  });

  it("rejects a whole number too large for its column (#1160)", () => {
    const { errors } = validateProgramSpecImport([spec({ sets: 2 ** 31 })]);
    expect(errors).toMatchObject([{ row: 1, field: "sets", code: "sets-invalid" }]);
  });

  it("rejects an empty lift and an invalid weekType", () => {
    const { errors } = validateProgramSpecImport([
      spec({ lift: "" }),
      spec({ weekType: "bogus" as NonNullable<LiftingProgramSpec["weekType"]> }),
    ]);
    expect(errors).toMatchObject([
      { row: 1, field: "lift", code: "lift-empty" },
      { row: 2, field: "weekType", code: "week-type-invalid" },
    ]);
  });
});
