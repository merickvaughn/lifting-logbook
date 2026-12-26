import {
  LiftingProgramSpec,
  parseLiftingProgramSpec,
  parseLiftRecords,
  parseTrainingMaxes,
  TrainingMax,
  updateMaxes,
} from "@src/core";
import { loadCsvFixture } from "../../../testUtils";

// The fixtures' program, which isn't a registered preset, so its workouts number the
// stored one-week block's days; none of these records has a lift override.
const RPT = { program: "RPT", liftOverrides: new Map(), modificationModes: new Map(), modificationMaxes: [] };

describe("updateMaxes", () => {
  it("updates only the correct training maxes and leaves others unchanged", () => {
    const tmData = loadCsvFixture("training_maxes.csv");
    const specData = loadCsvFixture("rpt_program_spec.csv");
    const liftData = loadCsvFixture("lift_records_week_1_20260105.csv");
    const newTmData = loadCsvFixture("training_maxes_20260105.csv");
    const trainingMaxes = parseTrainingMaxes(tmData);
    const expectedMaxes = parseTrainingMaxes(newTmData);
    const programSpec = parseLiftingProgramSpec(specData);
    const liftRecords = parseLiftRecords(liftData);
    const { maxes: updatedMaxes, flagged } = updateMaxes(programSpec, trainingMaxes, liftRecords, RPT);
    expect(Array.isArray(updatedMaxes)).toBe(true);
    expect(updatedMaxes.length).toBe(trainingMaxes.length);
    expect(Array.isArray(flagged)).toBe(true);

    // Check that at least one max was updated (date or weight changed)
    const changed = updatedMaxes.some(
      (um, i) =>
        um.weight !== trainingMaxes[i]!.weight ||
        um.dateUpdated.getTime() !== trainingMaxes[i]!.dateUpdated.getTime(),
    );
    expect(changed).toBe(true);

    // Lifts whose computed new TM is an increase — applied directly
    const expectedUpdates: TrainingMax[] = [
      { lift: "BB Row", dateUpdated: new Date("2026-01-05"), weight: 180 },
      { lift: "Calf Raise", dateUpdated: new Date("2026-01-05"), weight: 220 },
      { lift: "C. Lat Raise", dateUpdated: new Date("2026-01-05"), weight: 13.75 },
    ];

    // Lifts whose computed new TM would be a reduction — flagged, not applied
    const expectedFlagged = [
      { lift: "Chin-up",  currentWeight: 245,   proposedWeight: 227.5 },
      { lift: "Dip",      currentWeight: 237.5,  proposedWeight: 227.5 },
      { lift: "Deadlift", currentWeight: 275,    proposedWeight: 267.5 },
    ];
    for (const ef of expectedFlagged) {
      const entry = flagged.find((f) => f.lift === ef.lift);
      expect(entry).toBeDefined();
      expect(entry!.currentWeight).toBe(ef.currentWeight);
      expect(entry!.proposedWeight).toBe(ef.proposedWeight);
    }

    // Check each lift
    trainingMaxes.forEach((orig, i) => {
      const updated = updatedMaxes[i]!;
      const lift = orig.lift;
      const updatedLiftIdx = expectedUpdates.findIndex(
        (eu) => eu.lift === lift,
      );
      if (updatedLiftIdx !== -1) {
        // Compare only the date part in UTC to avoid timezone issues
        expect(updated.dateUpdated.toISOString().slice(0, 10)).toBe(
          expectedUpdates[updatedLiftIdx]!.dateUpdated
            .toISOString()
            .slice(0, 10),
        );
        expect(updated.weight).toBe(expectedUpdates[updatedLiftIdx]!.weight);
      } else {
        // Should remain unchanged
        expect(updated.dateUpdated).toEqual(orig.dateUpdated);
        expect(updated.weight).toBe(orig.weight);
      }
    });
    expect(updatedMaxes).toEqual(expectedMaxes);
    // Test for idempotency by re-running with updated maxes
    expect(updateMaxes(programSpec, updatedMaxes, liftRecords, RPT).maxes).toEqual(
      expectedMaxes,
    );
  });

  it("test week: final set weight becomes new TM with no increment", () => {
    const tmData = loadCsvFixture("training_maxes.csv");
    const specData = loadCsvFixture("rpt_program_spec_test_week.csv");
    const liftData = loadCsvFixture("lift_records_test_week.csv");
    const expectedData = loadCsvFixture("training_maxes_test_week.csv");
    const trainingMaxes = parseTrainingMaxes(tmData);
    const programSpec = parseLiftingProgramSpec(specData);
    const liftRecords = parseLiftRecords(liftData);
    const expectedMaxes = parseTrainingMaxes(expectedData);

    const { maxes: updated } = updateMaxes(programSpec, trainingMaxes, liftRecords, RPT);
    expect(updated).toEqual(expectedMaxes);

    // Specifically verify no increment was applied
    const benchMax = updated.find((m) => m.lift === "Bench P.")!;
    expect(benchMax.weight).toBe(185); // final set weight, not 185 + 2.5 increment
  });

  it("test week: skips update when final set notes flag abnormal condition", () => {
    const tmData = loadCsvFixture("training_maxes.csv");
    const specData = loadCsvFixture("rpt_program_spec_test_week.csv");
    const trainingMaxes = parseTrainingMaxes(tmData);
    const programSpec = parseLiftingProgramSpec(specData);

    // All 5 sets flagged as injury
    const liftRecords = [1, 2, 3, 4, 5].map((setNum) => ({
      program: "RPT",
      macrocycleNum: 1,
      workoutNum: 1,
      date: new Date("2026-01-05"),
      lift: "Bench P." as const,
      setNum,
      weight: 100 + setNum * 20,
      reps: setNum === 5 ? 1 : 3,
      notes: "injury",
    }));

    const { maxes: updated } = updateMaxes(programSpec, trainingMaxes, liftRecords, RPT);
    const benchMax = updated.find((m) => m.lift === "Bench P.")!;
    const originalBenchMax = trainingMaxes.find((m) => m.lift === "Bench P.")!;
    expect(benchMax.weight).toBe(originalBenchMax.weight); // unchanged
  });

  it("deload week: returns maxes unchanged", () => {
    const tmData = loadCsvFixture("training_maxes.csv");
    const specData = loadCsvFixture("rpt_program_spec_deload_week.csv");
    const trainingMaxes = parseTrainingMaxes(tmData);
    const programSpec = parseLiftingProgramSpec(specData);

    // A completed deload set — should never update the max
    const liftRecords = [1, 2, 3].map((setNum) => ({
      program: "RPT",
      macrocycleNum: 1,
      workoutNum: 1,
      date: new Date("2026-01-05"),
      lift: "Bench P." as const,
      setNum,
      weight: 100,
      reps: 5,
      notes: "",
    }));

    const { maxes: updated } = updateMaxes(programSpec, trainingMaxes, liftRecords, RPT);
    const benchMax = updated.find((m) => m.lift === "Bench P.")!;
    const originalBenchMax = trainingMaxes.find((m) => m.lift === "Bench P.")!;
    expect(benchMax.weight).toBe(originalBenchMax.weight);
    expect(benchMax.dateUpdated).toEqual(originalBenchMax.dateUpdated);
  });
});

describe("updateMaxes — a record's prescription is its workout day's (issue #1028)", () => {
  const row = (
    week: number,
    offset: number,
    lift: string,
    reps: number,
    increment: number,
  ): LiftingProgramSpec => ({
    week,
    offset,
    lift,
    increment,
    order: 1,
    sets: 3,
    reps,
    amrap: true,
    warmUpPct: "",
    wtDecrementPct: 0,
    activation: "",
  });
  const set1 = (workoutNum: number, lift: string, weight: number, reps: number) => ({
    program: "5-3-1",
    macrocycleNum: 1,
    workoutNum,
    date: new Date("2026-05-01"),
    lift,
    setNum: 1,
    weight,
    reps,
    notes: "",
  });
  const max = (lift: string, weight: number): TrainingMax => ({
    lift,
    weight,
    dateUpdated: new Date("2026-04-01"),
  });
  const replace = (lift: string, replacedBy: string) => ({
    lift,
    action: "replace" as const,
    replacedBy,
  });
  const fiveThreeOne = (liftOverrides = new Map<number, ReturnType<typeof replace>[]>()) => ({
    program: "5-3-1",
    liftOverrides,
    modificationModes: new Map(),
    modificationMaxes: [],
  });

  it("progresses a Manage Lifts replacement's own training max by its slot's rules", () => {
    const spec = [row(1, 0, "Deadlift", 5, 10), row(1, 2, "Squat", 5, 5)];

    const { maxes } = updateMaxes(
      spec,
      [max("Deadlift", 300), max("Rack Pull", 350)],
      [set1(1, "Rack Pull", 360, 5)],
      fiveThreeOne(new Map([[1, [replace("Deadlift", "Rack Pull")]]])),
    );

    expect(maxes).toEqual([
      max("Deadlift", 300),
      { lift: "Rack Pull", weight: 370, dateUpdated: new Date("2026-05-01") },
    ]);
  });

  it("skips a Manage Lifts replacement with no training max, and progresses the rest (#1103)", () => {
    const spec = [row(1, 0, "Deadlift", 5, 10), row(1, 2, "Squat", 5, 5)];

    const { maxes, skipped } = updateMaxes(
      spec,
      [max("Deadlift", 300), max("Squat", 250)],
      [set1(1, "Rack Pull", 360, 5), set1(3, "Squat", 260, 5)],
      fiveThreeOne(new Map([[1, [replace("Deadlift", "Rack Pull")]]])),
    );

    expect(maxes).toEqual([max("Deadlift", 300), { lift: "Squat", weight: 265, dateUpdated: new Date("2026-05-01") }]);
    expect(skipped).toEqual([{ lift: "Rack Pull", reason: "no-training-max" }]);
  });

  it("gives sets logged under a chain's earlier name the slot's prescription", () => {
    // Squat → Front Squat → Box Squat. The sets were logged while the slot held Front
    // Squat, which the spec doesn't name: they take Squat's row and progress Front
    // Squat's own max.
    const spec = [row(1, 0, "Squat", 5, 5)];

    const { maxes } = updateMaxes(
      spec,
      [max("Squat", 250), max("Front Squat", 200), max("Box Squat", 220)],
      [set1(1, "Front Squat", 210, 5)],
      fiveThreeOne(new Map([[1, [replace("Squat", "Front Squat"), replace("Front Squat", "Box Squat")]]])),
    );

    expect(maxes).toEqual([
      max("Squat", 250),
      { lift: "Front Squat", weight: 215, dateUpdated: new Date("2026-05-01") },
      max("Box Squat", 220),
    ]);
  });

  it("reads a tiled program week's prescription from its block week", () => {
    // A 3-week block across 5-3-1's 12 weeks, one day a week: workout 6 is program
    // week 6, which tiles from block week 3 (1 rep), not week 1 (5 reps).
    const spec = [row(1, 0, "Squat", 5, 5), row(2, 0, "Squat", 3, 5), row(3, 0, "Squat", 1, 5)];

    const { maxes } = updateMaxes(spec, [max("Squat", 250)], [set1(6, "Squat", 260, 1)], fiveThreeOne());

    expect(maxes).toEqual([{ lift: "Squat", weight: 265, dateUpdated: new Date("2026-05-01") }]);
  });

  it("reads the prescription of the record's own day when a lift trains on two days", () => {
    const spec = [row(1, 0, "Squat", 8, 5), row(1, 2, "Squat", 3, 5)];

    const { maxes } = updateMaxes(spec, [max("Squat", 250)], [set1(2, "Squat", 260, 3)], fiveThreeOne());

    expect(maxes).toEqual([{ lift: "Squat", weight: 265, dateUpdated: new Date("2026-05-01") }]);
  });

  it("progresses a lift a day plans twice from its first occurrence only (issue #1027)", () => {
    // Squat for 5 reps, then Squat again for 12 lighter reps as extra volume. The
    // second occurrence's set 1 meets the first row's 5 reps at a lower weight; read
    // under the first row, it would take the training max down and flag a reduction.
    const spec = [row(1, 0, "Squat", 5, 5), row(1, 0, "Squat", 12, 5)];

    const { maxes, flagged } = updateMaxes(
      spec,
      [max("Squat", 250)],
      [{ ...set1(1, "Squat", 150, 12), occurrence: 1 }, set1(1, "Squat", 260, 5)],
      fiveThreeOne(),
    );

    expect(maxes).toEqual([{ lift: "Squat", weight: 265, dateUpdated: new Date("2026-05-01") }]);
    expect(flagged).toEqual([]);
  });

  it("takes the week type from the record's block week", () => {
    const spec = [
      row(1, 0, "Squat", 5, 5),
      { ...row(2, 0, "Squat", 5, 5), weekType: "deload" as const },
    ];

    const { maxes } = updateMaxes(spec, [max("Squat", 250)], [set1(4, "Squat", 260, 5)], fiveThreeOne());

    expect(maxes).toEqual([max("Squat", 250)]);
  });
});

describe("updateMaxes — lookup semantics (issue #983)", () => {
  function baseline() {
    const trainingMaxes = parseTrainingMaxes(loadCsvFixture("training_maxes.csv"));
    const programSpec = parseLiftingProgramSpec(loadCsvFixture("rpt_program_spec.csv"));
    const liftRecords = parseLiftRecords(loadCsvFixture("lift_records_week_1_20260105.csv"));
    return { trainingMaxes, programSpec, liftRecords };
  }

  it("flags reductions in record iteration order, exactly", () => {
    // The hoisted lookups must not change *which* record decides a lift or in
    // what order the flags are pushed: the sequence is the order those lifts'
    // set-1 records appear in the input, which is what the per-record scan produced.
    const { trainingMaxes, programSpec, liftRecords } = baseline();
    const { flagged } = updateMaxes(programSpec, trainingMaxes, liftRecords, RPT);
    const flaggedLifts = new Set(["Chin-up", "Dip", "Deadlift"]);
    const expectedOrder = liftRecords
      .filter((r) => r.setNum === 1 && flaggedLifts.has(r.lift))
      .map((r) => r.lift);
    expect(flagged.map((f) => f.lift)).toEqual(expectedOrder);
    expect(flagged).toHaveLength(3);
  });

  it("uses the first entry when a lift appears twice in the training maxes, leaving the second untouched", () => {
    const { trainingMaxes, programSpec, liftRecords } = baseline();
    const squat = trainingMaxes.find((tm) => tm.lift === "Deadlift");
    if (!squat) throw new Error("fixture has no Deadlift max");
    const duplicated = [...trainingMaxes, { ...squat, weight: 999 }];

    const { maxes } = updateMaxes(programSpec, duplicated, liftRecords, RPT);

    const [first, second] = maxes.filter((m) => m.lift === "Deadlift");
    // Deadlift is a flagged reduction in this fixture: the first entry is the
    // one consulted (and left at its weight), the duplicate is never touched.
    expect(first?.weight).toBe(squat.weight);
    expect(second?.weight).toBe(999);
  });

  describe("a lift spelled differently across its record, max and spec row (#1118)", () => {
    const row = (lift: string, weekType?: "test"): LiftingProgramSpec => ({
      week: 1,
      offset: 0,
      lift,
      increment: 5,
      order: 1,
      sets: 3,
      reps: 8,
      amrap: false,
      warmUpPct: "0.6",
      wtDecrementPct: 0,
      activation: "",
      ...(weekType && { weekType }),
    });
    const max = (lift: string, weight: number, date = "2025-12-29"): TrainingMax =>
      ({ lift, weight, dateUpdated: new Date(date) }) as TrainingMax;
    const record = (lift: string, setNum = 1, weight = 200) =>
      ({
        program: "RPT",
        macrocycleNum: 1,
        workoutNum: 1,
        date: new Date("2026-01-05"),
        lift,
        setNum,
        weight,
        reps: 8,
        notes: "",
      }) as Parameters<typeof updateMaxes>[2][number];

    it("progresses a max and a record stored by id against a spec row named by display name", () => {
      const { maxes, flagged } = updateMaxes(
        [row("Bench Press")],
        [max("bench-press", 200)],
        [record("bench-press")],
        RPT,
      );
      expect(maxes).toEqual([{ lift: "bench-press", weight: 205, dateUpdated: new Date("2026-01-05") }]);
      expect(flagged).toEqual([]);
    });

    it("progresses a max stored under the program's name from a record stored by id", () => {
      const { maxes } = updateMaxes([row("Bench Press")], [max("Bench Press", 200)], [record("bench-press")], RPT);
      expect(maxes[0]).toMatchObject({ lift: "Bench Press", weight: 205 });
    });

    it("progresses the most recently updated of two max rows, and flags it by its own name", () => {
      const rows = [max("Bench Press", 225, "2025-01-01"), max("bench-press", 300, "2025-12-29")];
      const { maxes, flagged } = updateMaxes([row("Bench Press")], rows, [record("bench-press")], RPT);
      expect(maxes[0]?.weight).toBe(225);
      expect(maxes[1]?.weight).toBe(300);
      expect(flagged).toEqual([{ lift: "bench-press", currentWeight: 300, proposedWeight: 205 }]);
    });

    it("gathers a test week's sets across spellings", () => {
      const { maxes } = updateMaxes(
        [row("Bench Press", "test")],
        [max("Bench Press", 200)],
        [record("Bench Press", 2, 210), record("bench-press", 3, 220)],
        RPT,
      );
      expect(maxes[0]?.weight).toBe(220);
    });

    it("doesn't mix two spellings a program plans as separate slots", () => {
      const { maxes, flagged } = updateMaxes(
        [row("Lateral Raises"), { ...row("Lateral Raise"), order: 2 }],
        [max("Lateral Raises", 12.5), max("Lateral Raise", 25)],
        [record("Lateral Raises", 1, 12.5)],
        RPT,
      );
      expect(maxes.map((m) => m.weight)).toEqual([17.5, 25]);
      expect(flagged).toEqual([]);
    });

    it("skips, and reports, a lift the program and the maxes don't know", () => {
      const noMax = updateMaxes([row("Bench Press")], [max("Bench Press", 200)], [record("deadlift")], RPT);
      expect(noMax.maxes).toEqual([max("Bench Press", 200)]);
      expect(noMax.skipped).toEqual([{ lift: "deadlift", reason: "no-training-max" }]);

      const noSpec = updateMaxes([row("Bench Press")], [max("deadlift", 200)], [record("Deadlift")], RPT);
      expect(noSpec.maxes).toEqual([max("deadlift", 200)]);
      expect(noSpec.skipped).toEqual([{ lift: "Deadlift", reason: "no-program-spec" }]);
    });

  });
});

// A modification decides which max its set moves (#1152). `none` moves nothing and `lift` moves
// the lift's. `own` moves a max of its own and never the lift's (#1153, below).
describe("updateMaxes — a set's modifications (issue #1152)", () => {
  const row: LiftingProgramSpec = {
    week: 1,
    offset: 0,
    lift: "Deadlift",
    increment: 5,
    order: 1,
    sets: 3,
    reps: 5,
    amrap: false,
    warmUpPct: "0.6",
    wtDecrementPct: 0,
    activation: "",
  };
  const startMax: TrainingMax = { lift: "Deadlift", weight: 300, dateUpdated: new Date("2025-12-29") };
  const set1 = (modifications?: string[]) =>
    ({
      program: "RPT",
      macrocycleNum: 1,
      workoutNum: 1,
      date: new Date("2026-01-05"),
      lift: "Deadlift",
      setNum: 1,
      weight: 310,
      reps: 5,
      notes: "",
      ...(modifications && { modifications }),
    }) as Parameters<typeof updateMaxes>[2][number];
  const modes = new Map([
    ["no-chalk", "none"],
    ["mixed-grip", "lift"],
    ["wide-grip", "own"],
  ] as const);
  const run = (modifications?: string[]) =>
    updateMaxes([row], [{ ...startMax }], [set1(modifications)], { ...RPT, modificationModes: modes });
  const progressed: TrainingMax = { lift: "Deadlift", weight: 315, dateUpdated: new Date("2026-01-05") };

  it("moves the lift's max for a set with no modifications, or only `lift` ones", () => {
    expect(run().maxes).toEqual([progressed]);
    expect(run([]).maxes).toEqual([progressed]);
    expect(run(["mixed-grip"]).maxes).toEqual([progressed]);
  });

  it("moves no max for a set with a `none` modification, even beside a `lift` one", () => {
    expect(run(["no-chalk"]).maxes).toEqual([startMax]);
    expect(run(["mixed-grip", "no-chalk"]).maxes).toEqual([startMax]);
  });

  it("moves no max for an `own` modification, which has no max of its own yet", () => {
    expect(run(["wide-grip"]).maxes).toEqual([startMax]);
    expect(run(["mixed-grip", "wide-grip"]).maxes).toEqual([startMax]);
  });

  it("moves no max for a modification it has no mode for, since `none` is the default", () => {
    expect(run(["deleted-row"]).maxes).toEqual([startMax]);
    const { maxes } = updateMaxes([row], [{ ...startMax }], [set1(["mixed-grip"])], RPT);
    expect(maxes).toEqual([startMax]);
  });

  it("doesn't report a lift with no max when its only sets move no max", () => {
    const result = updateMaxes([row], [], [set1(["no-chalk"])], { ...RPT, modificationModes: modes });
    expect(result.skipped).toEqual([]);
  });

  it("leaves a `none` set out of a test week's candidates", () => {
    const testRow: LiftingProgramSpec = { ...row, weekType: "test" };
    const sets = [
      { ...set1(), setNum: 1, weight: 320 },
      { ...set1(["no-chalk"]), setNum: 2, weight: 340 },
      { ...set1(), setNum: 3, weight: 330, notes: "injury" },
    ];
    const { maxes } = updateMaxes([testRow], [{ ...startMax }], sets, { ...RPT, modificationModes: modes });
    // Set 3 is abnormal and set 2 is modified, so set 1 decides.
    expect(maxes).toEqual([{ lift: "Deadlift", weight: 320, dateUpdated: new Date("2026-01-05") }]);
  });
});

// A complex's weight is set by its weakest lift, so a component's set is no attempt at that
// lift's max (#1494). Read as one, set 1 below the max proposed a lower max and was flagged.
describe("updateMaxes — a set done in a complex (issue #1494)", () => {
  const row: LiftingProgramSpec = {
    week: 1,
    offset: 0,
    lift: "Deadlift",
    increment: 5,
    order: 1,
    sets: 3,
    reps: 5,
    amrap: false,
    warmUpPct: "0.6",
    wtDecrementPct: 0,
    activation: "",
  };
  const startMax: TrainingMax = { lift: "Deadlift", weight: 300, dateUpdated: new Date("2025-12-29") };
  const set1 = (weight: number, complex?: string) =>
    ({
      program: "RPT",
      macrocycleNum: 1,
      workoutNum: 1,
      date: new Date("2026-01-05"),
      lift: "Deadlift",
      setNum: 1,
      weight,
      reps: 5,
      notes: "",
      ...(complex && { complex, complexRound: 1 }),
    }) as Parameters<typeof updateMaxes>[2][number];

  it("neither moves nor flags the max for a complex set below it", () => {
    const tagged = updateMaxes([row], [{ ...startMax }], [set1(135, "Complex 1A")], RPT);
    expect(tagged.maxes).toEqual([startMax]);
    expect(tagged.flagged).toEqual([]);
    // The same set outside a complex is an attempt, and its lower max is flagged.
    const untagged = updateMaxes([row], [{ ...startMax }], [set1(135)], RPT);
    expect(untagged.flagged).toEqual([{ lift: "Deadlift", currentWeight: 300, proposedWeight: 140 }]);
  });

  it("leaves complex sets numbered after a linear lift's own sets out of its session", () => {
    const linear: LiftingProgramSpec = { ...row, progression: "linear" };
    const own = [1, 2, 3].map((setNum) => ({ ...set1(300), setNum }));
    // The converter numbers a lift's complex sets after its own, on the same day: sets 4 and 5,
    // short of the 5-rep target. Read as the session's, they would hold the max back.
    const inComplex = [4, 5].map((setNum) => ({ ...set1(95, "Complex 1A"), setNum, reps: 3 }));
    const { maxes } = updateMaxes([linear], [{ ...startMax }], [...own, ...inComplex], RPT);
    expect(maxes).toEqual([{ lift: "Deadlift", weight: 305, dateUpdated: new Date("2026-01-05") }]);
  });

  it("doesn't move the max for a complex set above it either", () => {
    const { maxes } = updateMaxes([row], [{ ...startMax }], [set1(310, "Complex 1A")], RPT);
    expect(maxes).toEqual([startMax]);
  });

  it("moves no own max for a complex set under an `own` modification", () => {
    const modes = new Map([["wide-grip", "own"] as const]);
    const result = updateMaxes(
      [row],
      [{ ...startMax }],
      [{ ...set1(310, "Complex 1A"), modifications: ["wide-grip"] }],
      { ...RPT, modificationModes: modes },
    );
    expect(result.modificationMaxes).toEqual([]);
  });
});

// A set's group and its later stages change nothing about its max (#1738): a grouped set moves a
// max as it would alone, and a staged set is read by its first stage, the record's weight and reps.
describe("updateMaxes — grouped and staged sets (issue #1738)", () => {
  const row: LiftingProgramSpec = {
    week: 1,
    offset: 0,
    lift: "Bench Press",
    increment: 5,
    order: 1,
    sets: 3,
    reps: 6,
    amrap: false,
    warmUpPct: "0.6",
    wtDecrementPct: 0,
    activation: "",
  };
  const startMax: TrainingMax = { lift: "Bench Press", weight: 200, dateUpdated: new Date("2025-12-29") };
  const set = (setNum: number, weight: number, extra: object = {}) =>
    ({
      program: "RPT",
      macrocycleNum: 1,
      workoutNum: 1,
      date: new Date("2026-01-05"),
      lift: "Bench Press",
      setNum,
      weight,
      reps: 6,
      notes: "",
      ...extra,
    }) as Parameters<typeof updateMaxes>[2][number];
  const sets = [set(1, 210), set(2, 190), set(3, 170)];
  const result = (records: Parameters<typeof updateMaxes>[2]) => updateMaxes([row], [{ ...startMax }], records, RPT);

  it("moves the max for a drop set whose first stage reaches the target, as without its stages", () => {
    const dropped = [
      set(1, 210, { setStyle: "drop", stages: [{ weight: 155, reps: 4 }, { weight: 115, reps: 3 }] }),
      ...sets.slice(1),
    ];
    const withStages = result(dropped);
    expect(withStages.maxes).toEqual(result(sets).maxes);
    expect(withStages.maxes).toEqual([{ lift: "Bench Press", weight: 215, dateUpdated: new Date("2026-01-05") }]);
    expect(withStages.flagged).toEqual(result(sets).flagged);
  });

  it("gives the same result for the same sets in a superset", () => {
    const grouped = sets.map((s) => ({ ...s, setGroup: "A" }));
    expect(result(grouped)).toEqual(result(sets));
  });
});

// An `own` modification moves a max of its own and leaves the lift's alone (#1153). Its gates are
// the lift's: set 1 of a first occurrence, reps met, newer than the max, and a reduction is flagged.
describe("updateMaxes — a modification's own max (issue #1153)", () => {
  const row: LiftingProgramSpec = {
    week: 1,
    offset: 0,
    lift: "Cable Curl",
    increment: 2.5,
    order: 1,
    sets: 3,
    reps: 10,
    amrap: false,
    warmUpPct: "0.6",
    wtDecrementPct: 0,
    activation: "",
  };
  const liftMax: TrainingMax = { lift: "Cable Curl", weight: 68.75, dateUpdated: new Date("2025-12-29") };
  const set = (setNum: number, weight: number, modifications?: string[], reps = 10) =>
    ({
      program: "RPT",
      macrocycleNum: 1,
      workoutNum: 1,
      date: new Date("2026-01-05"),
      lift: "Cable Curl",
      setNum,
      weight,
      reps,
      notes: "",
      ...(modifications && { modifications }),
    }) as Parameters<typeof updateMaxes>[2][number];
  const modes = new Map([
    ["no-chalk", "none"],
    ["mixed-grip", "lift"],
    ["wide-grip", "own"],
  ] as const);
  const wideMax = (weight: number, dateUpdated = "2025-12-29") => ({
    modificationId: "wide-grip",
    weight,
    dateUpdated: new Date(dateUpdated),
  });
  const run = (records: Parameters<typeof updateMaxes>[2], modificationMaxes = [wideMax(65)], spec = row) =>
    updateMaxes([spec], [{ ...liftMax }], records, { ...RPT, modificationModes: modes, modificationMaxes });

  it("moves only the modification's own max for a set with an `own` modification", () => {
    const result = run([set(1, 65, ["wide-grip"])]);
    expect(result.modificationMaxes).toEqual([
      { modificationId: "wide-grip", weight: 67.5, dateUpdated: new Date("2026-01-05") },
    ]);
    expect(result.maxes).toEqual([liftMax]);
  });

  it("moves the own max beside a `lift` modification too", () => {
    const result = run([set(1, 65, ["mixed-grip", "wide-grip"])]);
    expect(result.modificationMaxes).toEqual([
      { modificationId: "wide-grip", weight: 67.5, dateUpdated: new Date("2026-01-05") },
    ]);
    expect(result.maxes).toEqual([liftMax]);
  });

  it("creates the own max at weight plus increment when it has none yet", () => {
    const result = run([set(1, 65, ["wide-grip"])], []);
    expect(result.modificationMaxes).toEqual([
      { modificationId: "wide-grip", weight: 67.5, dateUpdated: new Date("2026-01-05") },
    ]);
    expect(result.maxes).toEqual([liftMax]);
    expect(result.flagged).toEqual([]);
  });

  it("moves nothing for an `own` set beside a `none` one", () => {
    const result = run([set(1, 65, ["no-chalk", "wide-grip"])]);
    expect(result.modificationMaxes).toEqual([wideMax(65)]);
    expect(result.maxes).toEqual([liftMax]);
  });

  it("moves the lift's max, not the own one, for a set with no modifications or only `lift` ones", () => {
    for (const modifications of [undefined, ["mixed-grip"]]) {
      const result = run([set(1, 70, modifications)]);
      expect(result.maxes).toEqual([{ lift: "Cable Curl", weight: 72.5, dateUpdated: new Date("2026-01-05") }]);
      expect(result.modificationMaxes).toEqual([wideMax(65)]);
    }
  });

  it("keeps the gates: only set 1, reps met, and newer than the own max", () => {
    expect(run([set(2, 65, ["wide-grip"])]).modificationMaxes).toEqual([wideMax(65)]);
    expect(run([set(1, 65, ["wide-grip"], 9)]).modificationMaxes).toEqual([wideMax(65)]);
    expect(run([set(1, 65, ["wide-grip"])], [wideMax(65, "2026-01-05")]).modificationMaxes).toEqual([
      wideMax(65, "2026-01-05"),
    ]);
    // With no max yet, a set that doesn't qualify creates none.
    expect(run([set(1, 65, ["wide-grip"], 9)], []).modificationMaxes).toEqual([]);
  });

  it("flags a reduction of the own max, naming the modification, rather than applying it", () => {
    const result = run([set(1, 60, ["wide-grip"])]);
    expect(result.modificationMaxes).toEqual([wideMax(65)]);
    expect(result.flagged).toEqual([
      { lift: "Cable Curl", currentWeight: 65, proposedWeight: 62.5, modificationId: "wide-grip" },
    ]);
  });

  it("needs no lift max for an `own` set, and reports none missing", () => {
    const result = updateMaxes([row], [], [set(1, 65, ["wide-grip"])], {
      ...RPT,
      modificationModes: modes,
      modificationMaxes: [wideMax(65)],
    });
    expect(result.skipped).toEqual([]);
    expect(result.modificationMaxes).toEqual([
      { modificationId: "wide-grip", weight: 67.5, dateUpdated: new Date("2026-01-05") },
    ]);
  });

  it("reports an `own` set with no spec row, and moves nothing", () => {
    const result = run([{ ...set(1, 65, ["wide-grip"]), lift: "Hammer Curl" }]);
    expect(result.skipped).toEqual([{ lift: "Hammer Curl", reason: "no-program-spec" }]);
    expect(result.modificationMaxes).toEqual([wideMax(65)]);
  });

  it("leaves a later occurrence's `own` set out, like the lift's", () => {
    const result = run([{ ...set(1, 65, ["wide-grip"]), occurrence: 1 }]);
    expect(result.modificationMaxes).toEqual([wideMax(65)]);
  });

  it("takes a test week's best own set, and keeps the own and lift sets apart", () => {
    const testRow: LiftingProgramSpec = { ...row, weekType: "test" };
    const records = [
      set(1, 70, ["wide-grip"]),
      set(2, 72.5, ["wide-grip"]),
      { ...set(3, 75, ["wide-grip"]), notes: "injury" },
      // An unmodified set beats every own set, but it is the lift's attempt, not the modification's.
      set(3, 80),
    ];
    const result = run(records, [wideMax(65)], testRow);
    expect(result.modificationMaxes).toEqual([
      { modificationId: "wide-grip", weight: 72.5, dateUpdated: new Date("2026-01-05") },
    ]);
    expect(result.maxes).toEqual([{ lift: "Cable Curl", weight: 80, dateUpdated: new Date("2026-01-05") }]);
  });

  it("returns the own maxes it was given, as copies, when no set moves them", () => {
    const given = [wideMax(65), { modificationId: "other", weight: 40, dateUpdated: new Date("2025-12-01") }];
    const result = run([set(1, 65, ["wide-grip"])], given);
    expect(result.modificationMaxes).toEqual([
      { modificationId: "wide-grip", weight: 67.5, dateUpdated: new Date("2026-01-05") },
      given[1],
    ]);
    expect(given[0]).toEqual(wideMax(65));
  });
});

// Imported history often names lifts the current program doesn't plan, and such a
// record used to throw, failing recalculation and the next macrocycle's start (#1150).
describe("updateMaxes — a record for a lift with no max or no spec row (issue #1150)", () => {
  function baseline() {
    const trainingMaxes = parseTrainingMaxes(loadCsvFixture("training_maxes.csv"));
    const programSpec = parseLiftingProgramSpec(loadCsvFixture("rpt_program_spec.csv"));
    const liftRecords = parseLiftRecords(loadCsvFixture("lift_records_week_1_20260105.csv"));
    return { trainingMaxes, programSpec, liftRecords };
  }
  const withoutDeadlift = (maxes: TrainingMax[]) => maxes.filter((m) => m.lift !== "Deadlift");

  it("progresses every other lift when one record's lift has no training max", () => {
    const { trainingMaxes, programSpec, liftRecords } = baseline();
    const full = updateMaxes(programSpec, trainingMaxes, liftRecords, RPT);
    // The fixture's run changes some maxes, so this compares more than an untouched array.
    expect(full.maxes).not.toEqual(trainingMaxes);
    expect(full.skipped).toEqual([]);

    const result = updateMaxes(programSpec, withoutDeadlift(trainingMaxes), liftRecords, RPT);

    expect(result.maxes).toEqual(withoutDeadlift(full.maxes));
    expect(result.flagged).toEqual(full.flagged.filter((f) => f.lift !== "Deadlift"));
    // One entry per lift, not per set.
    expect(result.skipped).toEqual([{ lift: "Deadlift", reason: "no-training-max" }]);
  });

  it("progresses every other lift when one record's lift has no spec row", () => {
    const { trainingMaxes, programSpec, liftRecords } = baseline();
    const full = updateMaxes(programSpec, trainingMaxes, liftRecords, RPT);

    const result = updateMaxes(
      programSpec.filter((ps) => ps.lift !== "Deadlift"),
      trainingMaxes,
      liftRecords,
      RPT,
    );

    // Deadlift keeps its max; every other lift progresses as before.
    const deadlift = trainingMaxes.find((m) => m.lift === "Deadlift");
    expect(result.maxes).toEqual(full.maxes.map((m) => (m.lift === "Deadlift" ? deadlift : m)));
    expect(result.flagged).toEqual(full.flagged.filter((f) => f.lift !== "Deadlift"));
    expect(result.skipped).toEqual([{ lift: "Deadlift", reason: "no-program-spec" }]);
  });

  it("reports a missing training max before a missing spec, and a missing max even on a deload spec", () => {
    const { trainingMaxes, programSpec, liftRecords } = baseline();
    const withoutSpec = programSpec.filter((ps) => ps.lift !== "Deadlift");
    expect(updateMaxes(withoutSpec, withoutDeadlift(trainingMaxes), liftRecords, RPT).skipped).toEqual([
      { lift: "Deadlift", reason: "no-training-max" },
    ]);

    const deloadSpec = programSpec.map((ps) => ({ ...ps, weekType: "deload" as const }));
    expect(updateMaxes(deloadSpec, withoutDeadlift(trainingMaxes), liftRecords, RPT).skipped).toEqual([
      { lift: "Deadlift", reason: "no-training-max" },
    ]);
  });
});
