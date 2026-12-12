import {
  densityRaisedMax,
  LiftingProgramSpec,
  LiftRecord,
  ProgressionSettings,
  TrainingMax,
  updateMaxes,
  UpdateMaxesOptions,
} from "@src/core";
import type { GroupTiming } from "@lifting-logbook/types";
import { rowGroupOptOut } from "@lifting-logbook/types/values";

// A capped group's members progress by `density` (#2065; proposal
// docs/proposals/2026-12-10-timed-groups.md): a zone whose reps beat the last zone's, on the same
// program day under the same cap, by 20% or more raises the max by the lesser of 5% and 5 lb.

const BASE: UpdateMaxesOptions = {
  program: "Custom",
  liftOverrides: new Map(),
  modificationModes: new Map(),
  modificationMaxes: [],
};
const NO_SETTINGS: ProgressionSettings = { liftMeta: [], userDefault: null, defaultWeightIncrement: null, customLifts: [] };
const withSettings = (settings: Partial<ProgressionSettings> = {}): UpdateMaxesOptions => ({
  ...BASE,
  progression: { ...NO_SETTINGS, ...settings },
});

const CAP: GroupTiming = { kind: "cap", seconds: 900 };

/** A row in a capped group, the same on each of `weeks` weeks at `offset`. */
const rows = (lift: string, fields: Partial<LiftingProgramSpec> = {}, weeks = 3, offset = 0): LiftingProgramSpec[] =>
  Array.from({ length: weeks }, (_, i) => ({
    week: (i + 1) as LiftingProgramSpec["week"],
    offset,
    lift,
    increment: 5,
    order: 1,
    sets: 3,
    reps: 5,
    amrap: false,
    warmUpPct: "",
    wtDecrementPct: 0,
    activation: "",
    group: "A",
    groupTiming: CAP,
    ...fields,
  }));
const max = (lift: string, weight: number, date = "2026-01-01"): TrainingMax => ({
  lift,
  weight,
  dateUpdated: new Date(date),
});
/** One zone: a set per entry of `reps`, all at `weight`. */
const zone = (lift: string, workoutNum: number, date: string, reps: number[], extra: Partial<LiftRecord> = {}): LiftRecord[] =>
  reps.map((r, i) => ({
    program: "Custom",
    macrocycleNum: 1,
    workoutNum,
    date: new Date(date),
    lift,
    setNum: i + 1,
    weight: 200,
    reps: r,
    notes: "",
    ...extra,
  }));

describe("densityRaisedMax (#2065)", () => {
  it.each([
    [200, 5, 205], // 5% is 10, so 5 lb
    [70, 2.5, 72.5], // 5% is 3.5, floored to the increment
    [60, 5, 65], // 5% is 3, under one increment: one increment
    [202.5, 5, 207.5], // a known max isn't rounded, only the raise
  ])("raises %p by the lesser of 5%% and 5 lb, loadable at increment %p, to %p", (from, increment, to) => {
    expect(densityRaisedMax(from, increment)).toBe(to);
  });
});

describe("updateMaxes — density for capped groups (#2065)", () => {
  const spec = rows("Bench Press");

  it("raises the max when the zone beats the last zone's reps by 20%", () => {
    const records = [...zone("Bench Press", 1, "2026-01-05", [5, 5, 5, 5]), ...zone("Bench Press", 2, "2026-01-12", [5, 5, 5, 5, 4])];
    const result = updateMaxes(spec, [max("Bench Press", 200)], records, withSettings());
    expect(result.maxes).toEqual([max("Bench Press", 205, "2026-01-12")]); // 24 reps against 20
  });

  it("moves nothing on a smaller gain", () => {
    const records = [...zone("Bench Press", 1, "2026-01-05", [5, 5, 5, 5]), ...zone("Bench Press", 2, "2026-01-12", [5, 5, 5, 5, 3])];
    const result = updateMaxes(spec, [max("Bench Press", 200)], records, withSettings());
    expect(result.maxes).toEqual([max("Bench Press", 200)]); // 23 against 20 is 15%
  });

  it("moves nothing on a first zone", () => {
    const result = updateMaxes(spec, [max("Bench Press", 200)], zone("Bench Press", 1, "2026-01-05", [5, 5, 5, 5, 5, 5]), withSettings());
    expect(result.maxes).toEqual([max("Bench Press", 200)]);
  });

  it("leaves out the sets logged after the cap ran out", () => {
    const records = [
      ...zone("Bench Press", 1, "2026-01-05", [5, 5, 5, 5]),
      ...zone("Bench Press", 2, "2026-01-12", [5, 5, 5, 5]),
      ...zone("Bench Press", 2, "2026-01-12", [5], { overTime: true, setNum: 5 }),
    ];
    const result = updateMaxes(spec, [max("Bench Press", 200)], records, withSettings());
    expect(result.maxes).toEqual([max("Bench Press", 200)]);
  });

  it("still decides a zone whose last set ran over the cap, on the sets before it", () => {
    const records = [
      ...zone("Bench Press", 1, "2026-01-05", [5, 5, 5, 5]),
      ...zone("Bench Press", 2, "2026-01-12", [5, 5, 5, 5, 5]),
      ...zone("Bench Press", 2, "2026-01-12", [5], { overTime: true, setNum: 6 }),
    ];
    const result = updateMaxes(spec, [max("Bench Press", 200)], records, withSettings());
    expect(result.maxes).toEqual([max("Bench Press", 205, "2026-01-12")]); // 25 counted against 20
  });

  it("reads no zone in a workout that split the group, which ran untimed (#2150)", () => {
    // 28 reps against 20 would raise it as a zone; split, the row's own sets of 5 fall short.
    const records = [...zone("Bench Press", 1, "2026-01-05", [5, 5, 5, 5]), ...zone("Bench Press", 2, "2026-01-12", [4, 4, 4, 4, 4, 4, 4])];
    const liftOverrides = new Map([[2, [{ lift: rowGroupOptOut("A"), action: "ungroup" as const }]]]);
    const result = updateMaxes(spec, [max("Bench Press", 200)], records, { ...withSettings(), liftOverrides });
    expect(result.maxes).toEqual([max("Bench Press", 200)]);
    // The same zones, with the group kept, raise it.
    expect(updateMaxes(spec, [max("Bench Press", 200)], records, withSettings()).maxes).toEqual([
      max("Bench Press", 205, "2026-01-12"),
    ]);
  });

  it("compares only with the same program day", () => {
    // Day 2 (offset 2) is capped too, with fewer reps; Monday's zones are what week 2's compares with.
    const twoDays = [...spec, ...rows("Bench Press", {}, 3, 2)];
    const records = [
      ...zone("Bench Press", 1, "2026-01-05", [5, 5, 5, 5]), // week 1 Monday: 20
      ...zone("Bench Press", 2, "2026-01-07", [3, 3, 3]), // week 1 Wednesday: 9
      ...zone("Bench Press", 3, "2026-01-12", [5, 5, 5, 4]), // week 2 Monday: 19
    ];
    const result = updateMaxes(twoDays, [max("Bench Press", 200)], records, withSettings());
    expect(result.maxes).toEqual([max("Bench Press", 200)]);
  });

  it("compares only with a zone under the same cap", () => {
    const changed = [...rows("Bench Press", {}, 1), ...rows("Bench Press", { groupTiming: { kind: "cap", seconds: 600 } }, 2).slice(1)];
    const records = [...zone("Bench Press", 1, "2026-01-05", [5, 5, 5, 5]), ...zone("Bench Press", 2, "2026-01-12", [5, 5, 5, 5, 5])];
    const result = updateMaxes(changed, [max("Bench Press", 200)], records, withSettings());
    expect(result.maxes).toEqual([max("Bench Press", 200)]);
  });

  it("raises once per zone that meets the bar, and a recalculation raises nothing more", () => {
    const records = [
      ...zone("Bench Press", 1, "2026-01-05", [5, 5]), // 10
      ...zone("Bench Press", 2, "2026-01-12", [5, 5, 2]), // 12: +20%
      ...zone("Bench Press", 3, "2026-01-19", [5, 5, 5]), // 15: +25%
    ];
    const once = updateMaxes(spec, [max("Bench Press", 200)], records, withSettings());
    expect(once.maxes).toEqual([max("Bench Press", 210, "2026-01-19")]);
    const again = updateMaxes(spec, once.maxes, records, withSettings());
    expect(again.maxes).toEqual(once.maxes);
  });

  it("is the default without progression settings too", () => {
    const records = [...zone("Bench Press", 1, "2026-01-05", [5, 5, 5, 5]), ...zone("Bench Press", 2, "2026-01-12", [5, 5, 5, 5, 5])];
    const result = updateMaxes(spec, [max("Bench Press", 200)], records, BASE);
    expect(result.maxes).toEqual([max("Bench Press", 205, "2026-01-12")]);
  });

  it("outranks the lift's own type and the lifter's default", () => {
    const records = [...zone("Bench Press", 1, "2026-01-05", [5, 5, 5, 5]), ...zone("Bench Press", 2, "2026-01-12", [5, 5, 5, 5, 5])];
    const result = updateMaxes(
      spec,
      [max("Bench Press", 200)],
      records,
      withSettings({ liftMeta: [{ lift: "Bench Press", progression: "linear" }], userDefault: { type: "manual" } }),
    );
    expect(result.maxes).toEqual([max("Bench Press", 205, "2026-01-12")]);
  });

  it("lets the row's own type win", () => {
    // Under amrap_gated, set 1 at 5 reps or more raises the max by the row's increment, zone or not.
    const own = rows("Bench Press", { progression: "amrap_gated" });
    const result = updateMaxes(own, [max("Bench Press", 200)], zone("Bench Press", 1, "2026-01-05", [5, 5]), withSettings());
    expect(result.maxes).toEqual([max("Bench Press", 205, "2026-01-05")]);
  });

  it("still holds the max on a row that holds it", () => {
    const held = rows("Bench Press", { holdsMax: true });
    const records = [...zone("Bench Press", 1, "2026-01-05", [5, 5, 5, 5]), ...zone("Bench Press", 2, "2026-01-12", [5, 5, 5, 5, 5])];
    const result = updateMaxes(held, [max("Bench Press", 200)], records, withSettings());
    expect(result.maxes).toEqual([max("Bench Press", 200)]);
  });

});
