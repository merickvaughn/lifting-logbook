import { classifyImport } from "@src/core";
import { loadCsvFixture } from "../../../testUtils";

/**
 * Golden outputs for the classifier, captured on the pre-#983 implementation.
 *
 * The existing suite pins only `type`, `bucket` and `confidence > 0.7`, which
 * is too weak to prove a refactor preserved the *scores*. These pin the full
 * `ImportClassification` — confidence, bucket, every reason string in order,
 * and every alternative with its close-call flag — for each shipped fixture plus
 * a table no profile matches. Deliberately kept after the refactor: they also
 * guard the thresholds in importThresholds.ts. A change that moves any of these
 * on purpose must update the literal and say why.
 *
 * Generated, not hand-written: each literal is
 * `JSON.stringify(classifyImport(loadCsvFixture(name)))` (and the same call on
 * AMBIGUOUS), captured by a throwaway test that printed the JSON and then
 * transcribed here with the keys unquoted. Regenerate the same way after an
 * intentional scoring or threshold change, and review the diff of the literal.
 *
 * #1531 added the custom-lifts profile: each fixture gains it as an alternative,
 * and no score of an existing profile moved.
 *
 * #1742 added the groups profile the same way: each fixture gains it at 0, and no
 * score of an existing profile moved.
 *
 * #1845 added the day-groups profile the same way: groups.csv (its `Lift` column) and the
 * ambiguous table (its shape) give it a little, every other fixture 0, and nothing else moved.
 *
 * #2287 added the equipment profile the same way: the ambiguous table (its shape) gives it 0.1,
 * every other fixture 0, and nothing else moved.
 */
const AMBIGUOUS = [["a", "b", "c"], ["1", "2", "3"], ["4", "5", "6"]];

describe("classifyImport — golden outputs", () => {
  it("lift_records.csv", () => {
    expect(classifyImport(loadCsvFixture("lift_records.csv"))).toEqual({
      type: "lift-records",
      confidence: 1,
      bucket: "high",
      reasons: [
        "Matched 9/9 expected columns (program, cycle, workout, set, reps, weight, date, lift, notes)",
        "Distinctive markers: cycle, workout, set",
        "100% of values matched known lifts",
        "9 columns (≈9 expected)"
      ],
      alternatives: [
        {
          type: "program-spec",
          confidence: 0.247,
          closeCall: false
        },
        {
          type: "training-maxes",
          confidence: 0.05,
          closeCall: false
        },
        {
          type: "strength-goals",
          confidence: 0,
          closeCall: false
        },
        {
          type: "complexes",
          confidence: 0,
          closeCall: false
        },
        {
          type: "custom-lifts",
          confidence: 0,
          closeCall: false
        },
        {
          type: "groups",
          confidence: 0,
          closeCall: false
        },
        {
          type: "day-groups",
          confidence: 0,
          closeCall: false
        },
        { type: "equipment", confidence: 0, closeCall: false }
      ]
    });
  });

  it("training_maxes.csv", () => {
    expect(classifyImport(loadCsvFixture("training_maxes.csv"))).toEqual({
      type: "training-maxes",
      confidence: 1,
      bucket: "high",
      reasons: [
        "Matched 4/4 expected columns (date updated, date, lift, weight)",
        "Distinctive marker: date updated",
        "100% of values matched known lifts",
        "3 columns (≈3 expected)"
      ],
      alternatives: [
        {
          type: "lift-records",
          confidence: 0.4333,
          closeCall: false
        },
        {
          type: "strength-goals",
          confidence: 0.1756,
          closeCall: false
        },
        {
          type: "program-spec",
          confidence: 0.0962,
          closeCall: false
        },
        {
          type: "complexes",
          confidence: 0,
          closeCall: false
        },
        {
          type: "custom-lifts",
          confidence: 0,
          closeCall: false
        },
        {
          type: "groups",
          confidence: 0,
          closeCall: false
        },
        {
          type: "day-groups",
          confidence: 0,
          closeCall: false
        },
        { type: "equipment", confidence: 0, closeCall: false }
      ]
    });
  });

  it("rpt_program_spec.csv", () => {
    expect(classifyImport(loadCsvFixture("rpt_program_spec.csv"))).toEqual({
      type: "program-spec",
      confidence: 0.8983,
      bucket: "medium",
      reasons: [
        "Matched 11/12 expected columns (week, offset, increment, order, sets, reps, amrap, warm-up, decrement, activation, lift)",
        "Distinctive markers: warm-up, amrap, activation, decrement",
        "11 columns (≈11 expected)"
      ],
      alternatives: [
        {
          type: "lift-records",
          confidence: 0.5667,
          closeCall: false
        },
        {
          type: "strength-goals",
          confidence: 0.0556,
          closeCall: false
        },
        {
          type: "training-maxes",
          confidence: 0,
          closeCall: false
        },
        {
          type: "complexes",
          confidence: 0,
          closeCall: false
        },
        {
          type: "custom-lifts",
          confidence: 0,
          closeCall: false
        },
        {
          type: "groups",
          confidence: 0,
          closeCall: false
        },
        {
          type: "day-groups",
          confidence: 0,
          closeCall: false
        },
        { type: "equipment", confidence: 0, closeCall: false }
      ]
    });
  });

  it("strength_goals.csv", () => {
    expect(classifyImport(loadCsvFixture("strength_goals.csv"))).toEqual({
      type: "strength-goals",
      confidence: 0.8889,
      bucket: "high",
      reasons: [
        "Matched 7/9 expected columns (goal, current tm, intermediate, advanced, elite, lift, start date)",
        "Distinctive markers: intermediate, advanced, elite, current tm, goal date",
        "5 columns (≈5 expected)"
      ],
      alternatives: [
        {
          type: "training-maxes",
          confidence: 0.275,
          closeCall: false
        },
        {
          type: "lift-records",
          confidence: 0.2528,
          closeCall: false
        },
        // #1531: shape alone, 5 columns against the 6 expected.
        {
          type: "custom-lifts",
          confidence: 0.1667,
          closeCall: false
        },
        {
          type: "program-spec",
          confidence: 0.0909,
          closeCall: false
        },
        {
          type: "complexes",
          confidence: 0,
          closeCall: false
        },
        {
          type: "groups",
          confidence: 0,
          closeCall: false
        },
        {
          type: "day-groups",
          confidence: 0,
          closeCall: false
        },
        { type: "equipment", confidence: 0, closeCall: false }
      ]
    });
  });

  // An export's complexes.csv (#1514), with a custom lift (Zercher Hold) written by name.
  it("complexes.csv", () => {
    expect(classifyImport(loadCsvFixture("complexes.csv"))).toEqual({
      type: "complexes",
      confidence: 1,
      bucket: "high",
      reasons: [
        "Matched 4/4 expected columns (complex, component, lift, reps)",
        "Distinctive marker: component",
        "8 columns (≈8 expected)"
      ],
      alternatives: [
        // #1558 widened the file to eight columns, the timing and max included, which moves the
        // other profiles' shape scores. The winner and bucket are unchanged.
        { type: "lift-records", confidence: 0.4365, closeCall: false },
        { type: "training-maxes", confidence: 0.3143, closeCall: false },
        { type: "program-spec", confidence: 0.2288, closeCall: false },
        { type: "strength-goals", confidence: 0.1356, closeCall: false },
        { type: "custom-lifts", confidence: 0, closeCall: false },
        { type: "groups", confidence: 0, closeCall: false },
        { type: "day-groups", confidence: 0, closeCall: false },
        { type: "equipment", confidence: 0, closeCall: false }
      ]
    });
  });

  // An export's custom-lifts.csv (#1531).
  it("custom-lifts.csv", () => {
    expect(classifyImport(loadCsvFixture("custom-lifts.csv"))).toEqual({
      type: "custom-lifts",
      confidence: 1,
      bucket: "high",
      reasons: [
        "Matched 6/6 expected columns (custom lift, classification, patterns, joint actions, complexity, bodyweight)",
        "Distinctive markers: classification, joint actions",
        "6 columns (≈6 expected)"
      ],
      alternatives: [
        { type: "strength-goals", confidence: 0.2156, closeCall: false },
        { type: "training-maxes", confidence: 0.2, closeCall: false },
        { type: "lift-records", confidence: 0.1889, closeCall: false },
        { type: "program-spec", confidence: 0.1508, closeCall: false },
        { type: "complexes", confidence: 0, closeCall: false },
        { type: "groups", confidence: 0, closeCall: false },
        { type: "day-groups", confidence: 0, closeCall: false },
        { type: "equipment", confidence: 0, closeCall: false }
      ]
    });
  });

  // An export's groups.csv (#1742): a superset and a circuit.
  it("groups.csv", () => {
    expect(classifyImport(loadCsvFixture("groups.csv"))).toEqual({
      type: "groups",
      confidence: 1,
      bucket: "high",
      reasons: [
        "Matched 3/3 expected columns (saved group, position, lift)",
        "Distinctive marker: saved group",
        "3 columns (≈3 expected)"
      ],
      alternatives: [
        { type: "training-maxes", confidence: 0.5, closeCall: false },
        { type: "lift-records", confidence: 0.3444, closeCall: false },
        { type: "day-groups", confidence: 0.2867, closeCall: false },
        { type: "complexes", confidence: 0.2, closeCall: false },
        { type: "strength-goals", confidence: 0.1756, closeCall: false },
        { type: "custom-lifts", confidence: 0.1, closeCall: false },
        { type: "program-spec", confidence: 0.0962, closeCall: false },
        { type: "equipment", confidence: 0, closeCall: false }
      ]
    });
  });

  it("ambiguous", () => {
    expect(classifyImport(AMBIGUOUS)).toEqual({
      type: null,
      confidence: 0.2,
      bucket: "low",
      // #1514 had the complexes profile (4 columns expected) edge out training-maxes on shape
      // alone; at 8 expected columns (#1558) it drops back and training-maxes leads again. The
      // groups profile (#1742) expects 3 columns, so it now leads on shape alone, as complexes
      // once did. Below auto-accept either way, so `type` stays null.
      reasons: [
        "3 columns (≈3 expected)"
      ],
      alternatives: [
        {
          type: "training-maxes",
          confidence: 0.15,
          closeCall: true
        },
        {
          type: "strength-goals",
          confidence: 0.12,
          closeCall: true
        },
        {
          type: "day-groups",
          confidence: 0.12,
          closeCall: true
        },
        {
          type: "custom-lifts",
          confidence: 0.1,
          closeCall: true
        },
        { type: "equipment", confidence: 0.1, closeCall: true },
        {
          type: "complexes",
          confidence: 0.075,
          closeCall: true
        },
        {
          type: "program-spec",
          confidence: 0.0545,
          closeCall: true
        },
        // #1742: 0.15 behind groups, which in floating point is just past CLOSE_CALL_DELTA.
        {
          type: "lift-records",
          confidence: 0.05,
          closeCall: false
        }
      ]
    });
  });
});
