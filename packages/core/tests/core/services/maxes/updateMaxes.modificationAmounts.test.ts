import { estimateOneRepMax, LiftingProgramSpec, LiftRecord, TrainingMax, updateMaxes, UpdateMaxesOptions } from "@src/core";

// A modification's load amount is a record of what was used, never an input (#2156,
// docs/proposals/2026-12-10-modification-load-amounts.md): a set gives the same maxes and the
// same estimate with an amount on it as without one.

const OPTIONS: UpdateMaxesOptions = {
  program: "Custom",
  liftOverrides: new Map(),
  modificationModes: new Map(),
  modificationMaxes: [],
};

const spec: LiftingProgramSpec[] = [
  {
    week: 1,
    offset: 0,
    lift: "Bench Press",
    increment: 2.5,
    order: 1,
    sets: 3,
    reps: 5,
    amrap: false,
    warmUpPct: "",
    wtDecrementPct: 0,
    activation: "",
  },
];
const maxes: TrainingMax[] = [{ lift: "Bench Press", weight: 200, dateUpdated: new Date("2026-01-01") }];

const sets = (extra: Partial<LiftRecord>): LiftRecord[] =>
  [5, 5, 6].map((reps, i) => ({
    program: "Custom",
    macrocycleNum: 1,
    workoutNum: 1,
    date: new Date("2026-01-05"),
    lift: "Bench Press",
    setNum: i + 1,
    weight: 200,
    reps,
    notes: "",
    ...extra,
  }));

describe("a modification's load amount changes no max or estimate (#2156)", () => {
  it("updateMaxes gives the same result with an amount on each set as without", () => {
    const plain = updateMaxes(spec, maxes, sets({ modifications: ["vest"] }), OPTIONS);
    const withAmount = updateMaxes(
      spec,
      maxes,
      sets({ modifications: ["vest"], modificationAmounts: { vest: 40 } }),
      OPTIONS,
    );
    expect(withAmount).toEqual(plain);
  });

  it("a much larger amount still gives the same result", () => {
    const small = updateMaxes(spec, maxes, sets({ modifications: ["chains"], modificationAmounts: { chains: 1 } }), OPTIONS);
    const large = updateMaxes(spec, maxes, sets({ modifications: ["chains"], modificationAmounts: { chains: 500 } }), OPTIONS);
    expect(large).toEqual(small);
  });

  it("the rep-max estimate is a function of weight and reps alone", () => {
    const set = sets({ modificationAmounts: { vest: 40 } })[0]!;
    expect(estimateOneRepMax(set.weight, set.reps)).toBe(estimateOneRepMax(200, 5));
  });
});
