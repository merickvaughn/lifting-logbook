import { floorToIncrement, keptSetReps, MROUND, PROG_SPEC_WORK_PCTS } from "@src/core";

describe("MROUND", () => {
  it("rounds to the nearest multiple", () => {
    expect(MROUND(183, 5)).toBe(185);
    expect(MROUND(182, 5)).toBe(180);
  });

  it("returns the unrounded value when the multiple is 0 (no NaN)", () => {
    // A custom program saved with increment 0 must not poison weight math.
    expect(MROUND(187, 0)).toBe(187);
    expect(Number.isNaN(MROUND(187, 0))).toBe(false);
  });
});

describe("floorToIncrement", () => {
  it("leaves an exact multiple of the increment unchanged", () => {
    expect(floorToIncrement(315)).toBe(315);
    expect(floorToIncrement(317.5)).toBe(317.5);
  });

  it("floors down to the nearest lower multiple (default 2.5)", () => {
    expect(floorToIncrement(316.9)).toBe(315);
    expect(floorToIncrement(203)).toBe(202.5);
  });

  it("respects a custom increment", () => {
    expect(floorToIncrement(23, 5)).toBe(20);
  });

  it("degrades to the unrounded value for a zero increment instead of dividing by zero", () => {
    expect(floorToIncrement(203, 0)).toBe(203);
  });
});

describe("PROG_SPEC_WORK_PCTS", () => {
  it("produces a descending percentage per set", () => {
    expect(PROG_SPEC_WORK_PCTS(3, 0.1)).toEqual([1, 0.9, 0.8]);
  });

  it("returns a single full-percentage set when there is no decrement", () => {
    expect(PROG_SPEC_WORK_PCTS(1, 0.1)).toEqual([1]);
    expect(PROG_SPEC_WORK_PCTS(3, 0)).toEqual([1, 1, 1]);
  });

  it("throws a RangeError when the decrement drives a set negative", () => {
    // 1 - (3 - 1) * 0.6 = -0.2 → final set would be a negative weight.
    expect(() => PROG_SPEC_WORK_PCTS(3, 0.6)).toThrow(RangeError);
  });

  it("allows a decrement exactly at the boundary (final set = 0)", () => {
    expect(PROG_SPEC_WORK_PCTS(3, 0.5)).toEqual([1, 0.5, 0]);
  });
});

// #1819: stored per-set targets a save or import didn't send are kept only while they still give one per set.
describe("keptSetReps", () => {
  it("keeps targets that still give one per set, and none", () => {
    expect(keptSetReps([5, 3, 1], 3)).toEqual([5, 3, 1]);
    expect(keptSetReps([], 4)).toEqual([]);
    expect(keptSetReps(null, 4)).toBeNull();
    expect(keptSetReps(undefined, 4)).toBeUndefined();
  });

  it("drops targets once the set count no longer matches them", () => {
    expect(keptSetReps([5, 3, 1], 4)).toBeNull();
    expect(keptSetReps([5, 3, 1], 2)).toBeNull();
  });
});
