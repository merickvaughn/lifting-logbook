import {
  LiftingProgramSpec,
  LiftRecord,
  ProgressionSettings,
  storedLiftProgression,
  TrainingMax,
  updateMaxes,
  UpdateMaxesOptions,
} from "@src/core";
import type { LastSetPlan } from "@lifting-logbook/types";
import { rowGroupOptOut } from "@lifting-logbook/types/values";

// updateMaxes moves each max by its lift's resolved progression type (#1211; proposal
// docs/proposals/2026-11-10-lift-progression-types.md, "Progression types" and "Lifts with no
// spec row"). The examples are the proposal's worked ones.

// An unregistered program, so its workouts number the stored block's days.
const BASE: UpdateMaxesOptions = {
  program: "Custom",
  liftOverrides: new Map(),
  modificationModes: new Map(),
  modificationMaxes: [],
};
const NO_SETTINGS: ProgressionSettings = { liftMeta: [], userDefault: null, defaultWeightIncrement: null, customLifts: [] };
const withSettings = (settings: Partial<ProgressionSettings> = {}, extra: Partial<UpdateMaxesOptions> = {}) => ({
  ...BASE,
  progression: { ...NO_SETTINGS, ...settings },
  ...extra,
});

const row = (lift: string, fields: Partial<LiftingProgramSpec> = {}): LiftingProgramSpec => ({
  week: 1,
  offset: 0,
  lift,
  increment: 2.5,
  order: 1,
  sets: 3,
  reps: 5,
  amrap: false,
  warmUpPct: "",
  wtDecrementPct: 0,
  activation: "",
  ...fields,
});
const max = (lift: string, weight: number, date = "2026-01-01"): TrainingMax => ({
  lift,
  weight,
  dateUpdated: new Date(date),
});
/** One session: a set per entry of `reps`, all at `weight`. */
const session = (lift: string, workoutNum: number, date: string, weight: number, reps: number[]): LiftRecord[] =>
  reps.map((r, i) => ({
    program: "Custom",
    macrocycleNum: 1,
    workoutNum,
    date: new Date(date),
    lift,
    setNum: i + 1,
    weight,
    reps: r,
    notes: "",
  }));

describe("updateMaxes — progression type per lift (#1211)", () => {
  describe("programs progress exactly as before", () => {
    it("keeps an RPT row on the set-1 rule when the lifter's default is linear", () => {
      // RPT's rows carry amrap_gated (presets/index.ts). Set 1 hits the target, later sets don't,
      // which linear would refuse.
      const spec = [row("Bench Press", { progression: "amrap_gated", reps: 6, wtDecrementPct: 0.1 })];
      const records = session("Bench Press", 1, "2026-01-05", 200, [6, 5, 4]);
      const result = updateMaxes(
        spec,
        [max("Bench Press", 200)],
        records,
        withSettings({ userDefault: { type: "linear", repsHigh: 5 } }),
      );
      expect(result.maxes).toEqual([max("Bench Press", 202.5, "2026-01-05")]);
    });

    it("follows the row's own type without progression settings", () => {
      const spec = [row("Back Squat", { progression: "manual" })];
      const result = updateMaxes(spec, [max("Back Squat", 100)], session("Back Squat", 1, "2026-01-05", 100, [5, 5, 5]), BASE);
      expect(result.maxes).toEqual([max("Back Squat", 100)]);
    });
  });

  // spec: quality-7
  describe("each type moves the max by its rule", () => {
    // Squat on linear, max 100, increment 2.5, 3×5: only Monday completes every set.
    const squatWeek = [
      ...session("Squat", 1, "2026-01-05", 100, [5, 5, 5]),
      ...session("Squat", 2, "2026-01-07", 102.5, [5, 5, 3]),
      ...session("Squat", 3, "2026-01-09", 102.5, [5, 4, 3]),
    ];

    it("runs the Squat linear example to 102.5", () => {
      const result = updateMaxes([row("Squat", { progression: "linear" })], [max("Squat", 100)], squatWeek, BASE);
      expect(result.maxes).toEqual([max("Squat", 102.5, "2026-01-05")]);
      expect(result.flagged).toEqual([]);
    });

    it("moves the same week further under amrap_gated, which reads only set 1", () => {
      const result = updateMaxes([row("Squat", { progression: "amrap_gated" })], [max("Squat", 100)], squatWeek, BASE);
      expect(result.maxes).toEqual([max("Squat", 105, "2026-01-09")]);
    });

    it("holds linear when a set is missing, inside a program", () => {
      const result = updateMaxes(
        [row("Squat", { progression: "linear" })],
        [max("Squat", 100)],
        session("Squat", 1, "2026-01-05", 100, [5, 5]),
        BASE,
      );
      expect(result.maxes).toEqual([max("Squat", 100)]);
    });

    it("runs the Cable Curl double example to 32.5", () => {
      // Range 8–12 at 30: 12,11,10 doesn't complete the range; 12,12,12 does.
      const spec = [row("Cable Curl", { progression: "double", repsLow: 8, reps: 12 })];
      const records = [
        ...session("Cable Curl", 1, "2026-01-05", 30, [12, 11, 10]),
        ...session("Cable Curl", 2, "2026-01-07", 30, [12, 12, 12]),
      ];
      const result = updateMaxes(spec, [max("Cable Curl", 30)], records, BASE);
      expect(result.maxes).toEqual([max("Cable Curl", 32.5, "2026-01-07")]);
    });

    it("reads double's range from the lift when the row names no type", () => {
      // The row's reps stay the target inside a program; the lift supplies the type.
      const spec = [row("Cable Curl", { reps: 12 })];
      const records = session("Cable Curl", 1, "2026-01-05", 30, [12, 12, 11]);
      const settings = { liftMeta: [{ lift: "Cable Curl", progression: "double" as const, repsLow: 8, repsHigh: 12 }] };
      expect(updateMaxes(spec, [max("Cable Curl", 30)], records, withSettings(settings)).maxes).toEqual([
        max("Cable Curl", 30),
      ]);
    });

    it("never moves a manual max in a training week", () => {
      const result = updateMaxes(
        [row("Farmer Carry", { progression: "manual" })],
        [max("Farmer Carry", 100)],
        session("Farmer Carry", 1, "2026-01-05", 120, [20, 20, 20]),
        BASE,
      );
      expect(result.maxes).toEqual([max("Farmer Carry", 100)]);
      expect(result.flagged).toEqual([]);
    });

    it("keeps test weeks and deloads the same for every type", () => {
      const tested = updateMaxes(
        [row("Farmer Carry", { progression: "manual", weekType: "test" })],
        [max("Farmer Carry", 100)],
        session("Farmer Carry", 1, "2026-01-05", 110, [5, 5, 3]),
        BASE,
      );
      expect(tested.maxes).toEqual([max("Farmer Carry", 110, "2026-01-05")]);

      const deload = updateMaxes(
        [row("Squat", { progression: "linear", weekType: "deload" })],
        [max("Squat", 100)],
        session("Squat", 1, "2026-01-05", 100, [5, 5, 5]),
        BASE,
      );
      expect(deload.maxes).toEqual([max("Squat", 100)]);
    });

    it("flags a linear reduction instead of applying it", () => {
      const result = updateMaxes(
        [row("Squat", { progression: "linear" })],
        [max("Squat", 100)],
        session("Squat", 1, "2026-01-05", 90, [5, 5, 5]),
        BASE,
      );
      expect(result.maxes).toEqual([max("Squat", 100)]);
      expect(result.flagged).toEqual([{ lift: "Squat", currentWeight: 100, proposedWeight: 92.5 }]);
    });

    describe("percent_wave moves once per wave", () => {
      const wave = (week: number) => row("Overhead Press", { week, progression: "percent_wave" });

      it("moves once at the end of a single pass, on the spec's last week", () => {
        // Unregistered, so the program is one pass of the spec's three weeks.
        const spec = [wave(1), wave(2), wave(3)];
        const records = [
          ...session("Overhead Press", 1, "2026-01-05", 80, [5, 5, 5]),
          ...session("Overhead Press", 2, "2026-01-12", 85, [3, 3, 3]),
          ...session("Overhead Press", 3, "2026-01-19", 90, [5, 3, 1]),
        ];
        const result = updateMaxes(spec, [max("Overhead Press", 100)], records, BASE);
        expect(result.maxes).toEqual([max("Overhead Press", 102.5, "2026-01-19")]);

        // Before the last week, nothing moves; a re-run after the bump moves nothing more.
        expect(updateMaxes(spec, [max("Overhead Press", 100)], records.slice(0, 6), BASE).maxes).toEqual([
          max("Overhead Press", 100),
        ]);
        expect(updateMaxes(spec, result.maxes, records, BASE).maxes).toEqual(result.maxes);
      });

      it("moves once per pass of a program that tiles its spec's weeks twice", () => {
        // 5-3-1 runs 12 weeks, so a 6-week spec tiles twice: weeks 6 and 12 end the two waves.
        const spec = [1, 2, 3, 4, 5, 6].map(wave);
        const records = [
          ...session("Overhead Press", 3, "2026-01-19", 90, [5, 3, 1]),
          ...session("Overhead Press", 6, "2026-02-09", 90, [5, 3, 1]),
          ...session("Overhead Press", 9, "2026-03-02", 92.5, [5, 3, 1]),
          ...session("Overhead Press", 12, "2026-03-23", 92.5, [5, 3, 1]),
        ];
        const result = updateMaxes(spec, [max("Overhead Press", 100)], records, { ...BASE, program: "5-3-1" });
        expect(result.maxes).toEqual([max("Overhead Press", 105, "2026-03-23")]);

        // Only the first wave has ended: one bump.
        const firstPass = updateMaxes(spec, [max("Overhead Press", 100)], records.slice(0, 9), { ...BASE, program: "5-3-1" });
        expect(firstPass.maxes).toEqual([max("Overhead Press", 102.5, "2026-02-09")]);
      });

      it("moves once when recalculated midway through the last week and again after it", () => {
        // Two days a week, so the last week is workouts 5 and 6.
        const spec = [1, 2, 3].flatMap((week) => [0, 1].map((offset) => ({ ...wave(week), offset })));
        const monday = session("Overhead Press", 5, "2026-01-19", 90, [5, 3, 1]);
        const wednesday = session("Overhead Press", 6, "2026-01-21", 90, [5, 3, 1]);
        const midweek = updateMaxes(spec, [max("Overhead Press", 100)], monday, BASE);
        expect(midweek.maxes).toEqual([max("Overhead Press", 102.5, "2026-01-19")]);

        expect(updateMaxes(spec, midweek.maxes, [...monday, ...wednesday], BASE).maxes).toEqual(midweek.maxes);
        expect(updateMaxes(spec, [max("Overhead Press", 100)], [...monday, ...wednesday], BASE).maxes).toEqual([
          max("Overhead Press", 102.5, "2026-01-21"),
        ]);
      });

      it("ends the wave on the last week that plans the lift", () => {
        // Week 4 is a deload that leaves Overhead Press out.
        const spec = [wave(1), wave(2), wave(3), row("Squat", { week: 4, weekType: "deload" })];
        const records = session("Overhead Press", 3, "2026-01-19", 90, [5, 3, 1]);
        expect(updateMaxes(spec, [max("Overhead Press", 100)], records, BASE).maxes).toEqual([
          max("Overhead Press", 102.5, "2026-01-19"),
        ]);
      });

      it("sets the max by a test week that ends the wave, without adding the increment", () => {
        const spec = [wave(1), wave(2), { ...wave(3), weekType: "test" as const }];
        const records = session("Overhead Press", 3, "2026-01-19", 105, [3, 2, 1]);
        expect(updateMaxes(spec, [max("Overhead Press", 100)], records, BASE).maxes).toEqual([
          max("Overhead Press", 105, "2026-01-19"),
        ]);
      });
    });
  });

  it("uses the row's increment in a program and the lift's own off it", () => {
    const settings = { liftMeta: [{ lift: "Cable Curl", progression: "amrap_gated" as const, progressionIncrement: 5, repsHigh: 10 }] };
    const records = session("Cable Curl", 1, "2026-01-05", 30, [10, 10, 10]);

    const inProgram = updateMaxes([row("Cable Curl", { reps: 10, increment: 2.5 })], [max("Cable Curl", 30)], records, withSettings(settings));
    expect(inProgram.maxes).toEqual([max("Cable Curl", 32.5, "2026-01-05")]);

    const offProgram = updateMaxes([row("Bench Press")], [max("Cable Curl", 30)], records, withSettings(settings));
    expect(offProgram.maxes).toEqual([max("Cable Curl", 35, "2026-01-05")]);
    expect(offProgram.skipped).toEqual([]);
  });

  describe("an off-program lift progresses by its own target", () => {
    const spec = [row("Bench Press")];

    it("aims linear at the lift's repsHigh", () => {
      const settings = { liftMeta: [{ lift: "Hammer Curl", progression: "linear" as const, repsHigh: 10 }], defaultWeightIncrement: 1.25 };
      const hit = updateMaxes(spec, [max("Hammer Curl", 40)], session("Hammer Curl", 1, "2026-01-05", 40, [10, 10]), withSettings(settings));
      expect(hit.maxes).toEqual([max("Hammer Curl", 41.25, "2026-01-05")]);

      const missed = updateMaxes(spec, [max("Hammer Curl", 40)], session("Hammer Curl", 1, "2026-01-05", 40, [10, 9]), withSettings(settings));
      expect(missed.maxes).toEqual([max("Hammer Curl", 40)]);
    });

    it("falls back to the catalog's default, and to the lifter's default over it", () => {
      // Cable Curl's catalog default is double 8–12.
      const records = session("Cable Curl", 1, "2026-01-05", 30, [12, 12, 12]);
      expect(updateMaxes(spec, [max("Cable Curl", 30)], records, withSettings()).maxes).toEqual([
        max("Cable Curl", 31.25, "2026-01-05"),
      ]);
      const userDefault = { type: "manual" as const };
      expect(updateMaxes(spec, [max("Cable Curl", 30)], records, withSettings({ userDefault })).maxes).toEqual([
        max("Cable Curl", 30),
      ]);
      // A custom lift named like a catalog one means the custom lift, which has no catalog default.
      const custom = updateMaxes(spec, [max("Cable Curl", 30)], records, withSettings({ customLifts: [{ name: "Cable Curl" }] }));
      expect(custom.skipped).toEqual([{ lift: "Cable Curl", reason: "no-target-reps" }]);
    });

    it("bumps percent_wave once when the macrocycle ends, and not before", () => {
      const settings = { liftMeta: [{ lift: "Hammer Curl", progression: "percent_wave" as const, progressionIncrement: 2.5 }] };
      const records = [
        ...session("Hammer Curl", 1, "2026-01-05", 40, [8, 8]),
        ...session("Hammer Curl", 2, "2026-01-12", 40, [8, 8]),
      ];
      expect(updateMaxes(spec, [max("Hammer Curl", 40)], records, withSettings(settings)).maxes).toEqual([
        max("Hammer Curl", 40),
      ]);
      const ended = updateMaxes(spec, [max("Hammer Curl", 40)], records, withSettings(settings, { endOfMacrocycle: true }));
      expect(ended.maxes).toEqual([max("Hammer Curl", 42.5, "2026-01-12")]);
    });

    it("reports a lift with no reps resolved, and moves nothing", () => {
      // A custom lift has no catalog default; the lifter's default names a type but no target.
      const records = session("Landmine Press", 1, "2026-01-05", 50, [10, 10]);
      const result = updateMaxes(
        spec,
        [max("Landmine Press", 50)],
        records,
        withSettings({ userDefault: { type: "linear" } }),
      );
      expect(result.maxes).toEqual([max("Landmine Press", 50)]);
      expect(result.skipped).toEqual([{ lift: "Landmine Press", reason: "no-target-reps" }]);
    });

    it("reads a stored range whose bottom is above its top as unset", () => {
      const crossed = { lift: "Landmine Press", progression: "linear" as const, repsLow: 12, repsHigh: 8 };
      expect(storedLiftProgression(crossed)).toEqual({ ...crossed, repsLow: null, repsHigh: null });

      const result = updateMaxes(
        spec,
        [max("Landmine Press", 50)],
        session("Landmine Press", 1, "2026-01-05", 50, [10, 10]),
        withSettings({ liftMeta: [crossed] }),
      );
      expect(result.skipped).toEqual([{ lift: "Landmine Press", reason: "no-target-reps" }]);
    });
  });

  // #1526: a row at a load percentage plans its sets at that share of the max, so a set's weight
  // is read back to the max it stands for (floored to the increment) before it progresses.
  describe("a row with a load percentage", () => {
    it("reads set 1 at 85% as the max it stands for, so the max moves up rather than being flagged", () => {
      // 87.5 ÷ 0.85 = 102.94, floored to 102.5; plus the 2.5 increment is 105.
      const spec = [row("Overhead Press", { progression: "amrap_gated", reps: 12, loadPct: 0.85 })];
      const records = session("Overhead Press", 1, "2026-01-05", 87.5, [12, 12, 12]);
      const result = updateMaxes(spec, [max("Overhead Press", 103.75)], records, BASE);
      expect(result.maxes).toEqual([max("Overhead Press", 105, "2026-01-05")]);
      expect(result.flagged).toEqual([]);
    });

    it("reads a test week's best attempt the same way", () => {
      const spec = [row("Overhead Press", { weekType: "test", sets: 1, reps: 1, loadPct: 0.5 })];
      const records = session("Overhead Press", 1, "2026-01-05", 55, [1]);
      const result = updateMaxes(spec, [max("Overhead Press", 100)], records, BASE);
      expect(result.maxes).toEqual([max("Overhead Press", 110, "2026-01-05")]);
    });

    it("starts an own max at the max a set at 70% stands for, not at the set's weight", () => {
      const spec = [row("Cable Curl", { progression: "linear", reps: 10, loadPct: 0.7 })];
      const options = { ...BASE, modificationModes: new Map([["wide-grip", "own" as const]]), modificationMaxes: [] };
      const own = session("Cable Curl", 1, "2026-01-05", 21, [10, 10, 10]).map((r) => ({ ...r, modifications: ["wide-grip"] }));
      // 21 ÷ 0.7 = 30; plus the increment is 32.5.
      expect(updateMaxes(spec, [max("Cable Curl", 40)], own, options).modificationMaxes).toEqual([
        { modificationId: "wide-grip", weight: 32.5, dateUpdated: new Date("2026-01-05") },
      ]);
    });
  });

  // #1739: a superset's rows progress each lift's max exactly as the rows would alone.
  it("moves each max of a superset as it would without the group", () => {
    const spec = (group?: string) => [
      row("Bench Press", { progression: "amrap_gated", reps: 6, wtDecrementPct: 0.1, ...(group && { group }) }),
      row("Barbell Row", { progression: "amrap_gated", reps: 8, order: 2, ...(group && { group }) }),
    ];
    const records = [
      ...session("Bench Press", 1, "2026-01-05", 200, [6, 5, 4]),
      ...session("Barbell Row", 1, "2026-01-05", 150, [7, 7, 7]),
    ].map((r) => ({ ...r, setGroup: "A" }));
    const maxes = [max("Bench Press", 200), max("Barbell Row", 150)];
    const grouped = updateMaxes(spec("A"), maxes, records, BASE);
    expect(grouped.maxes).toEqual([max("Bench Press", 202.5, "2026-01-05"), max("Barbell Row", 150)]);
    expect(grouped).toEqual(updateMaxes(spec(), maxes, records, BASE));
  });

  // #1740: a row planning a drop set on its last working set. Rule `all` needs every planned stage
  // done on that set; rule `first` reads its first stage alone, as any set.
  describe("a row's last-set plan", () => {
    const plan = (rule: "first" | "all"): LastSetPlan => ({ style: "drop", stages: 2, reps: 8, dropPct: 20, rule });
    const spec = (rule: "first" | "all", fields: Partial<LiftingProgramSpec> = {}) => [
      row("Bench Press", { progression: "linear", reps: 5, lastSet: plan(rule), ...fields }),
    ];
    /** Three sets of 5 at 200, the last logged with `stages` (none when undefined). */
    const records = (stages?: number[], setStyle: "drop" | "rest_pause" = "drop") =>
      session("Bench Press", 1, "2026-01-05", 200, [5, 5, 5]).map((r) =>
        r.setNum === 3 && stages ? { ...r, setStyle, stages: stages.map((reps, i) => ({ weight: 160 - i * 30, reps })) } : r,
      );
    const run = (rows: LiftingProgramSpec[], logged: LiftRecord[]) =>
      updateMaxes(rows, [max("Bench Press", 200)], logged, BASE).maxes;
    const moved = [max("Bench Press", 202.5, "2026-01-05")];
    const unmoved = [max("Bench Press", 200)];

    it("moves the max under rule all when every planned stage reached its reps", () => {
      expect(run(spec("all"), records([8, 9]))).toEqual(moved);
    });

    it.each([
      ["a stage short of its planned reps", [8, 7]],
      ["a missing planned stage", [8]],
      ["no stages at all", undefined],
    ])("holds the max under rule all with %s", (_label, stages) => {
      expect(run(spec("all"), records(stages))).toEqual(unmoved);
    });

    it("holds it under rule all when the last set was logged in another style", () => {
      expect(run(spec("all"), records([8, 8], "rest_pause"))).toEqual(unmoved);
    });

    it.each([
      ["a stage short", [8, 7]],
      ["no stages", undefined],
    ])("moves the max under rule first with %s: the stages don't matter", (_label, stages) => {
      expect(run(spec("first"), records(stages))).toEqual(moved);
    });

    // #1741: the last set owes the drops its plan could give the weight it was planned at, priced
    // with the row's increment: from 20 at 50%, an increment of 5 plans 10, 5 and 0, and 10 plans 10
    // and 0. A drop straight to 0 doesn't stand in for the drops the plan could give.
    it("reads the drops the last set owes from its planned weight and the row's increment", () => {
      const halves: LastSetPlan = { style: "drop", stages: 4, reps: null, dropPct: 50, rule: "all" };
      const light = session("Bench Press", 1, "2026-01-05", 20, [5, 5, 5]).map((r) =>
        r.setNum === 3
          ? { ...r, plannedWeight: 20, setStyle: "drop" as const, stages: [{ weight: 10, reps: 6 }, { weight: 0, reps: 6 }] }
          : r,
      );
      const runAt = (increment: number) =>
        updateMaxes([row("Bench Press", { progression: "linear", reps: 5, increment, lastSet: halves })], [max("Bench Press", 20)], light, BASE)
          .maxes;
      expect(runAt(5)).toEqual([max("Bench Press", 20)]);
      expect(runAt(10)).toEqual([max("Bench Press", 30, "2026-01-05")]);
      // Logged at 0 with no stages: planned at 200 it owes every planned drop, and planned at 0 none.
      const stripped = (plannedWeight: number) =>
        records(undefined).map((r) => (r.setNum === 3 ? { ...r, weight: 0, plannedWeight } : r));
      expect(run(spec("all"), stripped(200))).toEqual(unmoved);
      expect(run(spec("all"), stripped(0))).toEqual(moved);
    });

    it("still needs the set's own reps under rule all", () => {
      const short = records([8, 8]).map((r) => (r.setNum === 3 ? { ...r, reps: 4 } : r));
      expect(run(spec("all"), short)).toEqual(unmoved);
    });

    it("reads the stages on an amrap_gated row whose one set is its last", () => {
      const one = (stages: number[]) => records(stages).filter((r) => r.setNum === 3).map((r) => ({ ...r, setNum: 1 }));
      const rows = spec("all", { progression: "amrap_gated", sets: 1 });
      expect(run(rows, one([8, 8]))).toEqual(moved);
      expect(run(rows, one([8, 2]))).toEqual(unmoved);
    });

    it("leaves a test week as it was", () => {
      const rows = spec("all", { weekType: "test" });
      expect(run(rows, records(undefined))).toEqual([max("Bench Press", 200, "2026-01-05")]);
    });

    // Set 1 decides an amrap_gated row, but rule `all` still reads its last working set's stages.
    it("reads the last set's stages on a three-set amrap_gated row", () => {
      const rows = spec("all", { progression: "amrap_gated" });
      expect(run(rows, records([8, 8]))).toEqual(moved);
      expect(run(rows, records([8, 7]))).toEqual(unmoved);
      expect(run(rows, records(undefined))).toEqual(unmoved);
    });

    it("holds the max under rule all when the last set wasn't logged", () => {
      // Sets 1, 2 and 4: three sets reaching the target, but none numbered 3, the row's last.
      const noLast = session("Bench Press", 1, "2026-01-05", 200, [5, 5, 5, 5]).filter((r) => r.setNum !== 3);
      expect(run(spec("all"), noLast)).toEqual(unmoved);
      expect(run(spec("first"), noLast)).toEqual(moved);
    });

    // Day 1 plans Bench Press with a drop set under rule `all`; Day 2 plans Squat alone, and the
    // lifter adds Bench Press there. The added sets fall back to Day 1's row for their progression,
    // but not for its last-set plan: the workout gave them none.
    describe("an added lift on a day that doesn't plan it", () => {
      const twoDays = [...spec("all"), row("Squat", { offset: 1, progression: "linear" })];
      const added = session("Bench Press", 2, "2026-01-07", 200, [5, 5, 5]);

      it("moves the max as usual, with no stages", () => {
        expect(run(twoDays, added)).toEqual([max("Bench Press", 202.5, "2026-01-07")]);
      });

      it("isn't held by the plan its fallback row has for its own day's sets", () => {
        // Day 1's sets, logged with no stages, hold the max; Day 2's added sets then move it.
        expect(run(twoDays, [...records(undefined), ...added])).toEqual([max("Bench Press", 202.5, "2026-01-07")]);
      });
    });
  });

  // #1527: the owner's OH Press-HV slot, 5×12 beside a main 3×8 on one training max.
  describe("a row that holds the max", () => {
    const hv = (fields: Partial<LiftingProgramSpec> = {}) =>
      row("Overhead Press", { progression: "amrap_gated", sets: 5, reps: 12, holdsMax: true, ...fields });
    const records = session("Overhead Press", 1, "2026-01-05", 90, [12, 12, 12, 12, 12]);

    it("leaves the max unchanged and flags nothing for set 1 at 90 × 12 against a 103.75 max", () => {
      const result = updateMaxes([hv()], [max("Overhead Press", 103.75)], records, BASE);
      expect(result.maxes).toEqual([max("Overhead Press", 103.75)]);
      expect(result.flagged).toEqual([]);
    });

    it("proposes the reduction without it, as before", () => {
      const result = updateMaxes([hv({ holdsMax: null })], [max("Overhead Press", 103.75)], records, BASE);
      expect(result.flagged).toEqual([{ lift: "Overhead Press", currentWeight: 103.75, proposedWeight: 92.5 }]);
    });

    it("still lets the lift's main row move the max", () => {
      const spec = [row("Overhead Press", { progression: "amrap_gated", reps: 8 }), hv({ offset: 1 })];
      const main = session("Overhead Press", 1, "2026-01-05", 105, [8, 8, 8]);
      const volume = session("Overhead Press", 2, "2026-01-06", 90, [12, 12, 12, 12, 12]);
      const result = updateMaxes(spec, [max("Overhead Press", 103.75)], [...main, ...volume], BASE);
      expect(result.maxes).toEqual([max("Overhead Press", 107.5, "2026-01-05")]);
      expect(result.flagged).toEqual([]);
    });

    it("isn't the row a set its day doesn't plan falls back to, even when it comes first", () => {
      // Workout 99 is past the program's days, so its sets take the lift's first row program-wide.
      const spec = [hv(), row("Overhead Press", { progression: "amrap_gated", reps: 8, offset: 1 })];
      const extra = session("Overhead Press", 99, "2026-01-05", 105, [8, 8, 8]);
      const result = updateMaxes(spec, [max("Overhead Press", 103.75)], extra, BASE);
      expect(result.maxes).toEqual([max("Overhead Press", 107.5, "2026-01-05")]);
    });

    it("holds the max on a day that plans the lift twice, the volume slot second", () => {
      // The second slot's sets never move the max (#1027); the main slot's still do.
      const spec = [
        row("Overhead Press", { progression: "amrap_gated", reps: 8 }),
        hv({ order: 2 }),
      ];
      const main = session("Overhead Press", 1, "2026-01-05", 105, [8, 8, 8]);
      const volume = session("Overhead Press", 1, "2026-01-05", 90, [12, 12, 12, 12, 12]).map((r) => ({
        ...r,
        occurrence: 1,
      }));
      const result = updateMaxes(spec, [max("Overhead Press", 103.75)], [...main, ...volume], BASE);
      expect(result.maxes).toEqual([max("Overhead Press", 107.5, "2026-01-05")]);
      expect(result.flagged).toEqual([]);
    });

    it("isn't the last week of a wave when it runs a week past the main row", () => {
      // Main slot weeks 1-3 on day 1, a holding volume slot weeks 1-4 on day 2: week 3 ends the
      // wave. Two days a week for weeks 1-3, so week 3's main day is workout 5.
      const spec = [
        ...[1, 2, 3].map((week) => row("Overhead Press", { week, progression: "percent_wave" })),
        ...[1, 2, 3, 4].map((week) => hv({ week, offset: 1, progression: "percent_wave" })),
      ];
      const records = session("Overhead Press", 5, "2026-01-19", 90, [5, 3, 1]);
      const result = updateMaxes(spec, [max("Overhead Press", 100)], records, BASE);
      expect(result.maxes).toEqual([max("Overhead Press", 102.5, "2026-01-19")]);
    });

    it("sets no max in a test week, and ends no percent_wave wave", () => {
      const test = updateMaxes(
        [hv({ weekType: "test", sets: 1, reps: 1 })],
        [max("Overhead Press", 100)],
        session("Overhead Press", 1, "2026-01-05", 120, [1]),
        BASE,
      );
      expect(test.maxes).toEqual([max("Overhead Press", 100)]);
      const wave = updateMaxes(
        [hv({ progression: "percent_wave" })],
        [max("Overhead Press", 100)],
        records,
        BASE,
      );
      expect(wave.maxes).toEqual([max("Overhead Press", 100)]);
    });
  });

  it("moves an own max by its lift's progression", () => {
    // Linear holds an own max when one of the session's sets misses (#1153 keeps the routing).
    const spec = [row("Cable Curl", { progression: "linear", reps: 10 })];
    const options = {
      ...BASE,
      modificationModes: new Map([["wide-grip", "own" as const]]),
      modificationMaxes: [{ modificationId: "wide-grip", weight: 25, dateUpdated: new Date("2026-01-01") }],
    };
    const own = (reps: number[]) =>
      session("Cable Curl", 1, "2026-01-05", 25, reps).map((r) => ({ ...r, modifications: ["wide-grip"] }));

    expect(updateMaxes(spec, [max("Cable Curl", 30)], own([10, 10, 9]), options).modificationMaxes).toEqual(
      options.modificationMaxes,
    );
    const hit = updateMaxes(spec, [max("Cable Curl", 30)], own([10, 10, 10]), options);
    expect(hit.modificationMaxes).toEqual([{ modificationId: "wide-grip", weight: 27.5, dateUpdated: new Date("2026-01-05") }]);
    expect(hit.maxes).toEqual([max("Cable Curl", 30)]);
  });
});

// #1578: a set past the plan, a set of a lift added for the day, or a set the lifter declined at
// Finish holds the max, whatever the progression type.
describe("updateMaxes — a held set (#1578)", () => {
  const held = (records: LiftRecord[]): LiftRecord[] => records.map((r) => ({ ...r, holdsMax: true }));

  it("doesn't let an extra set past the plan stop a linear lift moving", () => {
    const spec = [row("Back Squat", { progression: "linear", reps: 5 })];
    const planned = session("Back Squat", 1, "2026-01-05", 100, [5, 5, 5]);
    const extra = session("Back Squat", 1, "2026-01-05", 100, [5, 5, 5, 3]).slice(3);
    // Counted, the extra set misses its 5 reps, so linear holds the max.
    expect(updateMaxes(spec, [max("Back Squat", 100)], [...planned, ...extra], BASE).maxes).toEqual([
      max("Back Squat", 100),
    ]);
    const result = updateMaxes(spec, [max("Back Squat", 100)], [...planned, ...held(extra)], BASE);
    expect(result.maxes).toEqual([max("Back Squat", 102.5, "2026-01-05")]);
  });

  it("doesn't move the max for a held set 1 that hit its target", () => {
    const spec = [row("Bench Press", { progression: "amrap_gated", reps: 5 })];
    const hit = session("Bench Press", 1, "2026-01-05", 200, [5, 5, 5]);
    expect(updateMaxes(spec, [max("Bench Press", 200)], hit, BASE).maxes).toEqual([
      max("Bench Press", 202.5, "2026-01-05"),
    ]);
    expect(updateMaxes(spec, [max("Bench Press", 200)], held(hit), BASE).maxes).toEqual([max("Bench Press", 200)]);
  });

  it("neither moves nor flags a max for a lift whose sets are all held", () => {
    const spec = [row("Bench Press", { progression: "amrap_gated", reps: 5 })];
    const light = session("Bench Press", 1, "2026-01-05", 150, [5, 5, 5]);
    // Counted, 150 x 5 against a 200 max proposes a reduction.
    expect(updateMaxes(spec, [max("Bench Press", 200)], light, BASE).flagged).not.toEqual([]);
    const result = updateMaxes(spec, [max("Bench Press", 200)], held(light), BASE);
    expect(result.maxes).toEqual([max("Bench Press", 200)]);
    expect(result.flagged).toEqual([]);
  });

  it("isn't a test week's best attempt", () => {
    const spec = [row("Deadlift", { weekType: "test", sets: 2, reps: 1 })];
    const attempt = session("Deadlift", 1, "2026-01-05", 200, [1]);
    const heavier = session("Deadlift", 1, "2026-01-05", 240, [1, 1]).slice(1);
    const alone = updateMaxes(spec, [max("Deadlift", 180)], attempt, BASE);
    expect(updateMaxes(spec, [max("Deadlift", 180)], [...attempt, ...heavier], BASE).maxes).not.toEqual(alone.maxes);
    const result = updateMaxes(spec, [max("Deadlift", 180)], [...attempt, ...held(heavier)], BASE);
    expect(result.maxes).toEqual(alone.maxes);
  });

  it("moves no own max", () => {
    const spec = [row("Cable Curl", { progression: "linear", reps: 10 })];
    const options = {
      ...BASE,
      modificationModes: new Map([["wide-grip", "own" as const]]),
      modificationMaxes: [{ modificationId: "wide-grip", weight: 25, dateUpdated: new Date("2026-01-01") }],
    };
    const own = session("Cable Curl", 1, "2026-01-05", 25, [10, 10, 10]).map((r) => ({ ...r, modifications: ["wide-grip"] }));
    expect(updateMaxes(spec, [max("Cable Curl", 30)], own, options).modificationMaxes).not.toEqual(options.modificationMaxes);
    expect(updateMaxes(spec, [max("Cable Curl", 30)], held(own), options).modificationMaxes).toEqual(
      options.modificationMaxes,
    );
  });
});

// #1819: an ascending row's top set is its last, and a row's per-set targets give each set its own.
describe("updateMaxes: ascending rows and per-set targets (#1819)", () => {
  /** One session of sets at the given weights and reps, set 1 first. */
  const climb = (lift: string, sets: ReadonlyArray<readonly [weight: number, reps: number]>): LiftRecord[] =>
    sets.map(([weight, reps], i) => ({
      program: "Custom",
      macrocycleNum: 1,
      workoutNum: 1,
      date: new Date("2026-01-05"),
      lift,
      setNum: i + 1,
      weight,
      reps,
      notes: "",
    }));

  it("reads an ascending amrap_gated row's last set, the top set, against its own target", () => {
    // 5/3/1's 5/3/1+ week: 5, 3 and 1+ reps, climbing to the top set.
    const spec = [row("Squat", { progression: "amrap_gated", reps: 1, wtDecrementPct: 0.1, ascending: true, setReps: [5, 3, 1] })];
    const records = climb("Squat", [[150, 5], [170, 3], [190, 4]]);
    const result = updateMaxes(spec, [max("Squat", 190)], records, BASE);
    expect(result.maxes).toEqual([max("Squat", 192.5, "2026-01-05")]);
  });

  it("doesn't read set 1 of an ascending row: a light set 1 that hit its reps moves nothing", () => {
    const spec = [row("Squat", { progression: "amrap_gated", reps: 5, wtDecrementPct: 0.1, ascending: true })];
    // The top set (set 3) missed its 5.
    const records = climb("Squat", [[150, 5], [170, 5], [190, 3]]);
    const result = updateMaxes(spec, [max("Squat", 190)], records, BASE);
    expect(result.maxes).toEqual([max("Squat", 190)]);
  });

  it("holds a linear row to each set's own target, so a set short of its own blocks the bump", () => {
    const spec = [row("Bench Press", { progression: "linear", reps: 1, setReps: [5, 3, 1] })];
    const hit = updateMaxes(spec, [max("Bench Press", 200)], session("Bench Press", 1, "2026-01-05", 200, [5, 3, 1]), BASE);
    expect(hit.maxes).toEqual([max("Bench Press", 202.5, "2026-01-05")]);
    const short = updateMaxes(spec, [max("Bench Press", 200)], session("Bench Press", 1, "2026-01-05", 200, [5, 2, 1]), BASE);
    expect(short.maxes).toEqual([max("Bench Press", 200)]);
  });

  it("reads a workout logged in the earlier, descending order by its heaviest set, not its planned top set", () => {
    // The row now ascends, but this workout was logged heaviest first; set 3 is its lightest.
    const spec = [row("Squat", { progression: "amrap_gated", reps: 5, wtDecrementPct: 0.1, ascending: true })];
    const hit = updateMaxes(spec, [max("Squat", 190)], climb("Squat", [[190, 6], [170, 5], [150, 5]]), BASE);
    expect(hit.maxes).toEqual([max("Squat", 192.5, "2026-01-05")]);
    expect(hit.flagged).toEqual([]);
    const missed = updateMaxes(spec, [max("Squat", 190)], climb("Squat", [[190, 3], [170, 5], [150, 5]]), BASE);
    expect(missed.maxes).toEqual([max("Squat", 190)]);
  });

  it("decides nothing until an ascending row's top set is logged, however heavy the sets before it", () => {
    const spec = [row("Squat", { progression: "amrap_gated", reps: 5, wtDecrementPct: 0.1, ascending: true })];
    const result = updateMaxes(spec, [max("Squat", 190)], climb("Squat", [[150, 5], [170, 5]]), BASE);
    expect(result.maxes).toEqual([max("Squat", 190)]);
    expect(result.flagged).toEqual([]);
  });
});

// A work/rest row (#2150, `20s on 10s off x8`) on `linear`: its rounds are its sets, each with the
// row's reps as its target, so the weight rises only when every round reaches it.
describe("updateMaxes — a work/rest row on linear (#2150)", () => {
  const tabata = row("Thruster", {
    progression: "linear",
    sets: 3,
    reps: 10,
    group: "A",
    groupTiming: { kind: "workrest", workSeconds: 20, restSeconds: 10, rounds: 8 },
  });

  it("raises the max when every one of the eight rounds reaches the target", () => {
    const records = session("Thruster", 1, "2026-01-05", 65, [10, 10, 10, 10, 10, 10, 10, 11]);
    const result = updateMaxes([tabata], [max("Thruster", 65)], records, BASE);
    expect(result.maxes).toEqual([max("Thruster", 67.5, "2026-01-05")]);
  });

  it("holds the max when one round falls short", () => {
    const records = session("Thruster", 1, "2026-01-05", 65, [10, 10, 10, 10, 10, 10, 9, 10]);
    const result = updateMaxes([tabata], [max("Thruster", 65)], records, BASE);
    expect(result.maxes).toEqual([max("Thruster", 65)]);
  });

  it("holds the max when fewer rounds than the timing's are logged, though the row plans three sets", () => {
    const records = session("Thruster", 1, "2026-01-05", 65, [10, 10, 10]);
    const result = updateMaxes([tabata], [max("Thruster", 65)], records, BASE);
    expect(result.maxes).toEqual([max("Thruster", 65)]);
  });

  it("aims every round at the top set's own reps when the row gives each set its reps", () => {
    const perSet = row("Thruster", { ...tabata, setReps: [8, 6, 4] });
    const records = session("Thruster", 1, "2026-01-05", 65, [8, 8, 8, 8, 8, 8, 8, 8]);
    const result = updateMaxes([perSet], [max("Thruster", 65)], records, BASE);
    expect(result.maxes).toEqual([max("Thruster", 67.5, "2026-01-05")]);
  });

  it("reads a workout that split the group by the row's own sets, as the logger planned it", () => {
    const records = session("Thruster", 1, "2026-01-05", 65, [10, 10, 10]);
    const liftOverrides = new Map([[1, [{ lift: rowGroupOptOut("A"), action: "ungroup" as const }]]]);
    const result = updateMaxes([tabata], [max("Thruster", 65)], records, { ...BASE, liftOverrides });
    expect(result.maxes).toEqual([max("Thruster", 67.5, "2026-01-05")]);
  });
});
