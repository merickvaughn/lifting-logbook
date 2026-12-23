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

  // Every session of a macrocycle is planned from the max it started with, so a second session from
  // before the change is still planned at 100 after the first raised the max to 105.
  it("several sessions planned at the whole max, then one at the share, flag no reduction", () => {
    const records = [
      ...session(1, "2026-01-05", 100, 100),
      ...session(2, "2026-01-08", 100, 100),
      ...session(3, "2026-01-12", 70, 70), // after the change: the stored max of 100 plans 70
    ];
    const result = run(rowAt(SHARE, "linear"), 100, records);
    expect(result.flagged).toEqual([]);
    expect(result.maxes[0]?.weight).toBe(105);
  });

  // A set with an `own` modification moves that modification's max, planned from the max it started with.
  it("several sessions planned at a whole own max, then one at the share, flag no reduction", () => {
    const records = [
      ...session(1, "2026-01-05", 100, 100),
      ...session(2, "2026-01-08", 100, 100),
      ...session(3, "2026-01-12", 70, 70),
    ].map((r) => ({ ...r, modifications: ["paused"] }));
    const row = rowAt(SHARE, "linear");
    const result = updateMaxes([row], [{ lift: row.lift, weight: 100, dateUpdated: new Date("2026-01-01") }], records, {
      program: "custom",
      liftOverrides: new Map(),
      modificationModes: new Map([["paused", "own"]]),
      modificationMaxes: [{ modificationId: "paused", weight: 100, dateUpdated: new Date("2026-01-01") }],
    });
    expect(result.flagged).toEqual([]);
    expect(result.modificationMaxes).toEqual([expect.objectContaining({ modificationId: "paused", weight: 105 })]);
  });

  // A bodyweight set's plan is its added load, so a plan equal to the max says nothing about the share.
  it("a bodyweight set keeps the row's share even when its plan equals the max", () => {
    const records = session(1, "2026-01-05", 100, 100).map((r) => ({ ...r, loggedBodyWeight: 0.5 }));
    expect(run(rowAt(SHARE, "linear"), 100, records).maxes[0]?.weight).toBe(150);
  });

  it("a test week set planned at the whole max reads as that max", () => {
    const row = { ...rowAt(SHARE, "linear"), weekType: "test" as const };
    const result = run(row, 100, session(1, "2026-01-05", 100, 100));
    expect(result.maxes[0]?.weight).toBe(100);
    expect(result.flagged).toEqual([]);
  });

  // At the share, 70 makes the max 105 (which plans 75), and 100 makes it 150 (which plans 105).
  it.each([
    ["planned at the share", 70, 70, 105],
    ["with no plan recorded", 100, undefined, 150],
  ])("a set %s still reads at the share", (_label, weight, plannedWeight, expected) => {
    const result = run(rowAt(SHARE, "linear"), 100, session(1, "2026-01-05", weight, plannedWeight));
    expect(result.maxes[0]?.weight).toBe(expected);
  });
});
