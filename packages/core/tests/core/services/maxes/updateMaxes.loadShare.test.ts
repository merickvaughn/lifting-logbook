import { LiftingProgramSpec, LiftRecord, MROUND, TrainingMax, updateMaxes } from "@src/core";

// #1840: a row with a load share plans a rounded share of the max. Reading that weight back as a
// max and flooring it lost the rounding, so the increment only restored the old max and a light
// lift never progressed. Progression now raises the planned weight by one increment.

const SHARES = [2 / 3, 0.75, 0.5, 0.7, 0.85];
const MAXES = Array.from({ length: 57 }, (_, i) => 20 + i * 5); // 20 to 300 lb

const rowAt = (loadPct: number, progression: "linear" | "double" | "amrap_gated"): LiftingProgramSpec => ({
  week: 1,
  offset: 0,
  lift: "Dumbbell Row",
  order: 1,
  sets: 3,
  reps: 10,
  amrap: false,
  increment: 5,
  warmUpPct: "",
  wtDecrementPct: 0,
  activation: "compound",
  progression,
  loadPct,
});

/** The new max after one session of `row` logged in full at `weight`. */
function maxAfter(row: LiftingProgramSpec, trainingMax: number, weight: number): number {
  const maxes: TrainingMax[] = [{ lift: row.lift, weight: trainingMax, dateUpdated: new Date("2026-01-01") }];
  const records: LiftRecord[] = Array.from({ length: row.sets }, (_, i) => ({
    program: "custom",
    macrocycleNum: 1,
    workoutNum: 1,
    date: new Date("2026-01-05"),
    lift: row.lift,
    setNum: i + 1,
    weight,
    reps: row.reps,
    notes: "",
  }));
  const result = updateMaxes([row], maxes, records, {
    program: "custom",
    liftOverrides: new Map(),
    modificationModes: new Map(),
    modificationMaxes: [],
  });
  return result.maxes[0]?.weight ?? NaN;
}

describe.each(["linear", "double", "amrap_gated"] as const)("updateMaxes with a load share (%s, #1840)", (progression) => {
  it.each(SHARES)("raises the max and the planned weight by one increment at a share of %d", (share) => {
    const row = rowAt(share, progression);
    const wrong: string[] = [];
    // Halves too: onboarding floors a training max to 2.5 lb.
    for (const trainingMax of MAXES.flatMap((m) => [m, m + 2.5])) {
      const planned = MROUND(trainingMax * share, row.increment);
      const next = maxAfter(row, trainingMax, planned);
      const nextPlanned = MROUND(next * share, row.increment);
      if (!(next > trainingMax) || nextPlanned !== planned + row.increment) {
        wrong.push(`${trainingMax}: ${planned} lb, then max ${next} plans ${nextPlanned} lb`);
      }
    }
    expect(wrong).toEqual([]);
  });

  // A kilogram lifter loads 20 kg for a planned 45 lb, which logs as 44.09 lb.
  it("progresses a weight logged just under the planned one in kilograms", () => {
    expect(maxAfter(rowAt(2 / 3, progression), 70, 44.09)).toBe(75);
  });
});

// #1855: a built-in row that gained a load share (#1852) reads the sets logged before the change.
// Those were planned at the whole max, which their `plannedWeight` records.
describe("updateMaxes reads a set at the share it was planned at (#1855)", () => {
  const SHARE = 0.7;
  const session = (workoutNum: number, date: string, weight: number, plannedWeight?: number): LiftRecord[] =>
    Array.from({ length: 3 }, (_, i) => ({
      program: "custom",
      macrocycleNum: 1,
      workoutNum,
      date: new Date(date),
      lift: "Dumbbell Row",
      setNum: i + 1,
      weight,
      reps: 10,
      notes: "",
      ...(plannedWeight !== undefined && { plannedWeight }),
    }));
  const run = (row: LiftingProgramSpec, trainingMax: number, records: LiftRecord[]) =>
    updateMaxes([row], [{ lift: row.lift, weight: trainingMax, dateUpdated: new Date("2026-01-01") }], records, {
      program: "custom",
      liftOverrides: new Map(),
      modificationModes: new Map(),
      modificationMaxes: [],
    });

  it("a set planned at the whole max progresses by one increment, and the next shared session flags no reduction", () => {
    const records = [
      ...session(1, "2026-01-05", 100, 100), // before the change: planned and lifted at the max of 100
      ...session(2, "2026-01-08", 75, 75), // after it: a max of 105 plans 75 at the share
    ];
    const result = run(rowAt(SHARE, "linear"), 100, records);
    expect(result.flagged).toEqual([]);
    // 100 becomes 105 (the old plan plus one increment); then 75 raises it to the max whose share plans 80.
    expect(result.maxes[0]?.weight).toBe(115);
  });

  it("a test week set planned at the whole max reads as that max", () => {
    const row = { ...rowAt(SHARE, "linear"), weekType: "test" as const };
    const result = run(row, 100, session(1, "2026-01-05", 100, 100));
    expect(result.maxes[0]?.weight).toBe(100);
    expect(result.flagged).toEqual([]);
  });

  it.each([
    ["planned at the share", 70, 70],
    ["with no plan recorded", 100, undefined],
  ])("a set %s still reads at the share", (_label, weight, plannedWeight) => {
    const withPlan = run(rowAt(SHARE, "linear"), 100, session(1, "2026-01-05", weight, plannedWeight));
    const asBefore = run(rowAt(SHARE, "linear"), 100, session(1, "2026-01-05", weight));
    expect(withPlan.maxes[0]?.weight).toBe(asBefore.maxes[0]?.weight);
    expect(withPlan.maxes[0]?.weight).toBeGreaterThan(weight === 70 ? 100 : 140);
  });
});
