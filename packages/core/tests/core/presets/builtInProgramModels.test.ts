import {
  COMPLEX_LIFT_PREFIX,
  LiftingProgramSpec,
  LiftRecord,
  liftKey,
  MROUND,
  PRESET_BASE_SPECS,
  PROG_SPEC_WORK_PCTS,
  programWorkoutKeys,
  specRowsForWorkoutDay,
  TrainingMax,
  updateMaxes,
  UpdateMaxesOptions,
} from "@src/core";

// #1825 (part of #1816): which program models the built-in programs plan, and that the two
// presets added for them progress their maxes by their authors' rules over a whole program.

type Model =
  | "superset"
  | "circuit"
  | "complex"
  | "lift twice in a day"
  | "loadPct"
  | "holdsMax"
  | "percent_wave"
  | "deload week"
  | "test week"
  | "drop set"
  | "rest-pause set";

/** The models one program's rows plan. */
function modelsOf(spec: readonly LiftingProgramSpec[]): Set<Model> {
  const models = new Set<Model>();
  const days = new Map<string, LiftingProgramSpec[]>();
  for (const row of spec) {
    const key = `${row.week}:${row.offset}`;
    days.set(key, [...(days.get(key) ?? []), row]);
    if (row.lift.startsWith(COMPLEX_LIFT_PREFIX)) models.add("complex");
    if (row.loadPct != null && row.loadPct !== 1) models.add("loadPct");
    if (row.holdsMax === true) models.add("holdsMax");
    if (row.progression === "percent_wave") models.add("percent_wave");
    if (row.weekType === "deload") models.add("deload week");
    if (row.weekType === "test") models.add("test week");
    if (row.lastSet?.style === "drop") models.add("drop set");
    if (row.lastSet?.style === "rest_pause") models.add("rest-pause set");
  }
  for (const rows of days.values()) {
    const groups = new Map<string, number>();
    for (const row of rows) if (row.group) groups.set(row.group, (groups.get(row.group) ?? 0) + 1);
    for (const size of groups.values()) {
      if (size === 2) models.add("superset");
      if (size >= 3) models.add("circuit");
    }
    const lifts = rows.map((row) => liftKey(row.lift));
    if (new Set(lifts).size < lifts.length) models.add("lift twice in a day");
  }
  return models;
}

describe("built-in program models (#1825)", () => {
  const used = new Map<Model, string[]>();
  for (const [id, spec] of Object.entries(PRESET_BASE_SPECS)) {
    for (const model of modelsOf(spec)) used.set(model, [...(used.get(model) ?? []), id]);
  }

  it("plans each of these models in the programs named", () => {
    expect(Object.fromEntries([...used].sort(([a], [b]) => a.localeCompare(b)))).toEqual({
      "deload week": ["531-bbb"],
      holdsMax: ["531-bbb"],
      "lift twice in a day": ["531-bbb"],
      loadPct: ["leangains", "rpt", "gvt-10x10", "531-bbb"],
      percent_wave: ["531-bbb"],
      superset: ["gvt-10x10"],
    });
  });

  // No built-in program plans these yet. Each has an issue, and the completion tests in
  // apps/api cover them on custom programs instead.
  it.each<[Model, string]>([
    ["circuit", "#1823: no faithful credited circuit program found"],
    ["drop set", "#1823: no faithful credited drop-set program found"],
    ["rest-pause set", "#1823: no faithful credited rest-pause program found"],
    ["test week", "#1823: the 7th Week Protocol has no primary source"],
    ["complex", "#1818: a built-in program can't plan a complex"],
  ])("plans no %s yet (%s)", (model) => {
    expect(used.get(model)).toBeUndefined();
  });
});

// An unregistered program's options, with the program set per test.
const BASE: Omit<UpdateMaxesOptions, "program"> = {
  liftOverrides: new Map(),
  modificationModes: new Map(),
  modificationMaxes: [],
};
const START = Date.UTC(2026, 0, 5); // a Monday

/**
 * Every set of every workout of a built-in program, logged at its planned weight. `reps` gives a
 * set's reps (by default the row's target), and `keep` which rows are logged (by default all).
 */
function completeProgram(
  program: string,
  maxes: readonly TrainingMax[],
  {
    reps = (row) => row.reps,
    keep = () => true,
  }: {
    reps?: (row: LiftingProgramSpec, setNum: number) => number;
    keep?: (row: LiftingProgramSpec) => boolean;
  } = {},
): LiftRecord[] {
  const spec = PRESET_BASE_SPECS[program] ?? [];
  const maxOf = new Map(maxes.map((m) => [liftKey(m.lift), m.weight]));
  return programWorkoutKeys(program, spec).flatMap(({ week, offset }, index) => {
    const date = new Date(START + ((week - 1) * 7 + offset) * 86_400_000);
    const seen = new Map<string, number>();
    return specRowsForWorkoutDay(spec, week, offset).flatMap((row) => {
      const key = liftKey(row.lift);
      const occurrence = seen.get(key) ?? 0;
      seen.set(key, occurrence + 1);
      if (!keep(row)) return [];
      const top = (maxOf.get(key) ?? 0) * (row.loadPct ?? 1);
      return PROG_SPEC_WORK_PCTS(row.sets, row.wtDecrementPct).map((pct: number, i: number): LiftRecord => ({
        program,
        macrocycleNum: 1,
        workoutNum: index + 1,
        date,
        lift: row.lift,
        setNum: i + 1,
        weight: MROUND(top * pct, row.increment),
        reps: reps(row, i + 1),
        notes: "",
        ...(occurrence > 0 ? { occurrence } : {}),
      }));
    });
  });
}

const max = (lift: string, weight: number): TrainingMax => ({ lift, weight, dateUpdated: new Date("2026-01-01") });
const weights = (maxes: readonly TrainingMax[]) => Object.fromEntries(maxes.map((m) => [m.lift, m.weight]));

describe("updateMaxes over a whole built-in program (#1825)", () => {
  describe("10×10", () => {
    const start = [
      max("Squat", 185),
      max("Dumbbell Lunge", 40),
      max("Incline Dumbbell Press", 45),
      max("Dumbbell Row", 50),
      max("Front Squat", 135),
      max("Romanian Deadlift", 155),
      max("Lat Pulldown", 100),
      max("Dumbbell Bench Press", 50),
    ];

    /** Each lift's planned working weight: its row's share of its max, rounded to the bar. */
    const planned = (maxes: readonly TrainingMax[]) =>
      Object.fromEntries(
        (PRESET_BASE_SPECS["gvt-10x10"] ?? []).map((row) => [
          row.lift,
          MROUND((maxes.find((m) => m.lift === row.lift)?.weight ?? 0) * (row.loadPct ?? 1), row.increment),
        ]),
      );

    it("runs 24 workouts and adds 5 lb to every lift whose sets all reached their reps", () => {
      const records = completeProgram("gvt-10x10", start);
      expect(new Set(records.map((r) => r.workoutNum)).size).toBe(24);
      const result = updateMaxes(PRESET_BASE_SPECS["gvt-10x10"] ?? [], start, records, { ...BASE, program: "gvt-10x10" });
      expect(planned(result.maxes)).toEqual(
        Object.fromEntries(Object.entries(planned(start)).map(([lift, weight]) => [lift, weight + 5])),
      );
      expect(result.flagged).toEqual([]);
      expect(result.skipped).toEqual([]);
    });

    // #1841: whatever the training max, including the light dumbbell maxes a share used to stall.
    it.each([40, 70, 100])("raises every lift's planned weight by 5 lb from a %d lb max (#1841)", (weight) => {
      const light = start.map((m) => max(m.lift, weight));
      const records = completeProgram("gvt-10x10", light);
      const result = updateMaxes(PRESET_BASE_SPECS["gvt-10x10"] ?? [], light, records, { ...BASE, program: "gvt-10x10" });
      expect(planned(result.maxes)).toEqual(
        Object.fromEntries(Object.entries(planned(light)).map(([lift, w]) => [lift, w + 5])),
      );
    });

    it("holds a lift when a set in every session falls short, whichever superset member it is", () => {
      const records = completeProgram("gvt-10x10", start, {
        reps: (row, setNum) => (row.lift === "Dumbbell Row" && setNum === 10 ? row.reps - 1 : row.reps),
      });
      const result = updateMaxes(PRESET_BASE_SPECS["gvt-10x10"] ?? [], start, records, { ...BASE, program: "gvt-10x10" });
      expect(weights(result.maxes)).toMatchObject({ "Dumbbell Row": 50, "Incline Dumbbell Press": 50 });
    });
  });

  describe("5/3/1 Boring But Big", () => {
    const start = [
      max("Overhead Press", 100),
      max("Deadlift", 300),
      max("Bench Press", 200),
      max("Squat", 250),
      max("Lat Pulldown", 120),
      max("Cable Crunch", 60),
    ];

    it("runs 48 workouts and raises each main lift once per 4-week cycle, and nothing else", () => {
      const records = completeProgram("531-bbb", start);
      expect(new Set(records.map((r) => r.workoutNum)).size).toBe(48);
      const result = updateMaxes(PRESET_BASE_SPECS["531-bbb"] ?? [], start, records, { ...BASE, program: "531-bbb" });
      // Three cycles: +5 lb a cycle for press and bench, +10 lb for deadlift and squat. The 5×10
      // slots and the assistance (manual) move nothing, and the 5×10 at 50% proposes no lower max.
      expect(weights(result.maxes)).toEqual({
        "Overhead Press": 115,
        Deadlift: 330,
        "Bench Press": 215,
        Squat: 280,
        "Lat Pulldown": 120,
        "Cable Crunch": 60,
      });
      expect(result.flagged).toEqual([]);
    });

    it("ends each cycle's wave with its 5/3/1 week, so the deload weeks alone move no max", () => {
      const spec = PRESET_BASE_SPECS["531-bbb"] ?? [];
      const deloadRecords = completeProgram("531-bbb", start, { keep: (row) => row.weekType === "deload" });
      // Three cycles' deload weeks, four workouts each.
      expect(new Set(deloadRecords.map((r) => r.workoutNum)).size).toBe(12);
      const deloads = updateMaxes(spec, start, deloadRecords, { ...BASE, program: "531-bbb" });
      expect(weights(deloads.maxes)).toEqual(weights(start));
      // Skipping every deload still raises each main lift once per cycle.
      const others = completeProgram("531-bbb", start, { keep: (row) => row.weekType !== "deload" });
      const noDeloads = updateMaxes(spec, start, others, { ...BASE, program: "531-bbb" });
      expect(weights(noDeloads.maxes)).toMatchObject({ "Overhead Press": 115, Deadlift: 330, "Bench Press": 215, Squat: 280 });
    });

    it("plans the main sets at 85/75/65% and the 5×10 at 50% in week 1", () => {
      // Workout 3 is week 1's bench day.
      const bench = completeProgram("531-bbb", start).filter((r) => r.workoutNum === 3 && r.lift === "Bench Press");
      expect(bench.filter((r) => !r.occurrence).map((r) => r.weight)).toEqual([170, 150, 130]);
      expect(bench.filter((r) => r.occurrence === 1).map((r) => r.weight)).toEqual([100, 100, 100, 100, 100]);
    });
  });
});
