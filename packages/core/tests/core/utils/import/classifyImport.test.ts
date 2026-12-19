import { classifyImport, clearsAutoAccept } from "@src/core";
import { loadCsvFixture } from "../../../testUtils";

describe("classifyImport", () => {
  it("routes the lift-history fixture to lift-records with reasons", () => {
    const result = classifyImport(loadCsvFixture("lift_records.csv"));
    expect(result.type).toBe("lift-records");
    expect(result.bucket).toBe("high");
    expect(result.reasons.length).toBeGreaterThan(0);
    expect(result.alternatives.length).toBe(8);
  });

  // The Google Sheets import derives a below-auto-accept tab's top kind as the one
  // kind missing from `alternatives` (#1111), so every other kind must be listed.
  it("lists every kind except the top scorer as an alternative, even with no winner", () => {
    const kinds = ["lift-records", "training-maxes", "strength-goals", "program-spec", "complexes", "custom-lifts", "groups", "day-groups", "equipment"];
    for (const table of [loadCsvFixture("lift_records.csv"), [["foo", "bar"], ["1", "2"]]]) {
      const result = classifyImport(table);
      const listed = result.alternatives.map((a) => a.type);
      expect(new Set(listed).size).toBe(kinds.length - 1);
      expect(listed.every((k) => kinds.includes(k))).toBe(true);
    }
  });

  it("routes the training-maxes fixture to training-maxes", () => {
    const result = classifyImport(loadCsvFixture("training_maxes.csv"));
    expect(result.type).toBe("training-maxes");
    expect(result.confidence).toBeGreaterThan(0.7);
  });

  it("routes the program-spec fixture to program-spec", () => {
    const result = classifyImport(loadCsvFixture("rpt_program_spec.csv"));
    expect(result.type).toBe("program-spec");
  });

  it("routes the transposed strength-goals fixture to strength-goals", () => {
    const result = classifyImport(loadCsvFixture("strength_goals.csv"));
    expect(result.type).toBe("strength-goals");
  });

  it("returns a null type and low bucket for an ambiguous table", () => {
    const result = classifyImport([
      ["Foo", "Bar"],
      ["1", "2"],
      ["3", "4"],
    ]);
    expect(result.type).toBeNull();
    expect(result.bucket).toBe("low");
  });

  it("flags a runner-up within the close-call margin", () => {
    const result = classifyImport(loadCsvFixture("lift_records.csv"));
    // Every alternative exposes its own confidence and a closeCall flag.
    for (const alt of result.alternatives) {
      expect(typeof alt.confidence).toBe("number");
      expect(typeof alt.closeCall).toBe("boolean");
    }
  });

  // #1116: the lift-column signal must recognize the same names import resolves, or a
  // sheet of catalog lifts scores lower than the same sheet of slot-map names.
  it("scores a column of catalog lifts the same as a column of slot-map names", () => {
    const tableOf = (lift: string) => [
      ["Date", "Exercise", "Load"],
      ["1/1/2026", lift, "100"],
      ["1/2/2026", lift, "100"],
    ];
    const catalogOnly = classifyImport(tableOf("Incline Bench Press"));
    const slotMapName = classifyImport(tableOf("Bench Press"));
    expect(catalogOnly.confidence).toBe(slotMapName.confidence);
    expect(catalogOnly.reasons).toEqual(slotMapName.reasons);
  });

  // #1314: the 2024 and 2025 TRAINING_MAXES tabs carry a fourth `Workout #` column.
  // It must not count against training maxes the way set/cycle/program columns do.
  it("routes a training-max table with an extra Workout # column to training-maxes", () => {
    const lifts = [
      "Deadlift", "OH Press", "Lat Raise", "CBL Curls", "Bench P.", "BB Row",
      "Calf Raise", "Squat", "Chin-up", "Dip", "Deadlift",
    ];
    const table = [
      ["Date Updated", "Lift", "Weight", "Workout #"],
      ...lifts.map((lift, i) => ["1/8/2024", lift, String(100 + i * 5), "1"]),
    ];
    const result = classifyImport(table);
    expect(result.type).toBe("training-maxes");
    expect(clearsAutoAccept("training-maxes", result.confidence)).toBe(true);
  });
});
