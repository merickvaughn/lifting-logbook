import { buildImportSlotMap, builtInLiftFor, validateTrainingMaxImport } from "@src/core";
import { TrainingMax } from "@src/core/models";

const TEST_SLOT_MAP: Readonly<Record<string, string>> = {
  "Squat": "back-squat",
  "Bench P.": "bench-press",
};

// Shaped like buildEffectiveSlotMap's output (issue #911/#914): a custom lift is
// keyed by both its display name and its own id, so a raw CSV name exactly
// matching a custom lift's name resolves to that lift's id, and an
// already-resolved id (e.g. from a prior import) passes through unchanged.
const CUSTOM_LIFT_SLOT_MAP: Readonly<Record<string, string>> = {
  ...TEST_SLOT_MAP,
  "Wide-Grip CBL Curls": "custom-lift-abc123",
  "custom-lift-abc123": "custom-lift-abc123",
};

function makeMax(overrides: Partial<TrainingMax> = {}): TrainingMax {
  return {
    dateUpdated: new Date("2026-01-01"),
    lift: "Squat" as TrainingMax["lift"],
    weight: 300,
    ...overrides,
  };
}

describe("validateTrainingMaxImport", () => {
  it("resolves a matched lift name to its canonical id", () => {
    const { valid, errors } = validateTrainingMaxImport([makeMax()], TEST_SLOT_MAP);
    expect(errors).toHaveLength(0);
    expect(valid).toHaveLength(1);
    expect(valid[0]!.lift).toBe("back-squat");
  });

  it("keeps an unmatched lift name verbatim rather than rejecting it", () => {
    const { valid, errors } = validateTrainingMaxImport(
      [makeMax({ lift: "Some Custom Lift" as TrainingMax["lift"] })],
      TEST_SLOT_MAP,
    );
    expect(errors).toHaveLength(0);
    expect(valid).toHaveLength(1);
    expect(valid[0]!.lift).toBe("Some Custom Lift");
  });

  // Issue #914: a CSV lift name that exactly matches an existing custom lift's
  // display name must resolve to that lift's id, the same way it already does
  // for lift-records via effectiveSlotMapFor — not pass through as raw text.
  it("resolves a CSV lift name matching an existing custom lift to that lift's id", () => {
    const { valid, errors } = validateTrainingMaxImport(
      [makeMax({ lift: "Wide-Grip CBL Curls" as TrainingMax["lift"] })],
      CUSTOM_LIFT_SLOT_MAP,
    );
    expect(errors).toHaveLength(0);
    expect(valid).toHaveLength(1);
    expect(valid[0]!.lift).toBe("custom-lift-abc123");
  });

  // The self-mapping half of buildEffectiveSlotMap: a row already pre-resolved
  // to a custom lift's own id (e.g. a splitDest-partitioned 1RM row, or a
  // re-import) must pass through unchanged rather than being treated as an
  // unrecognized name.
  it("passes an already-resolved custom lift id through unchanged", () => {
    const { valid, errors } = validateTrainingMaxImport(
      [makeMax({ lift: "custom-lift-abc123" as TrainingMax["lift"] })],
      CUSTOM_LIFT_SLOT_MAP,
    );
    expect(errors).toHaveLength(0);
    expect(valid).toHaveLength(1);
    expect(valid[0]!.lift).toBe("custom-lift-abc123");
  });

  it("flags an empty lift", () => {
    const { valid, errors } = validateTrainingMaxImport(
      [makeMax({ lift: "" as TrainingMax["lift"] })],
      TEST_SLOT_MAP,
    );
    expect(valid).toHaveLength(0);
    expect(errors[0]).toMatchObject({ row: 1, field: "lift", code: "lift-empty" });
  });

  it("flags a non-numeric weight", () => {
    const { valid, errors } = validateTrainingMaxImport([makeMax({ weight: NaN })], TEST_SLOT_MAP);
    expect(valid).toHaveLength(0);
    expect(errors[0]).toMatchObject({ row: 1, field: "weight", code: "weight-invalid" });
  });

  // Regression guard (#911 review): membership must be Object.hasOwnProperty,
  // not a bare `slotMap[liftStr] ?? liftStr` lookup — `??` only catches
  // null/undefined, not an inherited Object.prototype member, so a lift name of
  // "toString"/"constructor"/"__proto__" must be kept verbatim (like any other
  // unmatched name) rather than resolving to an inherited function/object.
  it.each(["toString", "constructor", "valueOf", "hasOwnProperty", "__proto__"])(
    "keeps lift name '%s' verbatim rather than resolving it via the prototype chain",
    (liftStr) => {
      const { valid, errors } = validateTrainingMaxImport(
        [makeMax({ lift: liftStr as TrainingMax["lift"] })],
        TEST_SLOT_MAP,
      );
      expect(errors).toHaveLength(0);
      expect(valid).toHaveLength(1);
      expect(typeof valid[0]!.lift).toBe("string");
      expect(valid[0]!.lift).toBe(liftStr);
    },
  );

  // #1116: a catalog name outside the slot map used to pass through as raw text, which
  // is what a program's lift holds and what the logger looks a max up by. Storing the
  // catalog id here would leave Leangains' "Romanian Deadlift" with no training max.
  it("keeps storing a catalog lift outside the slot map under its display name", () => {
    const { valid, errors } = validateTrainingMaxImport(
      [makeMax({ lift: "Romanian Deadlift" as TrainingMax["lift"] })],
      buildImportSlotMap([]),
    );
    expect(errors).toHaveLength(0);
    expect(valid[0]!.lift).toBe("Romanian Deadlift");
  });

  // #1499: the 2026 sheet's 65 lb row is Wide-Grip Cable Curl's training max, not Cable Curl's.
  it("imports a Wide-Grip CBL Curls max as Wide-Grip Cable Curl's", () => {
    const { valid, errors } = validateTrainingMaxImport(
      [makeMax({ lift: "Wide-Grip CBL Curls" as TrainingMax["lift"], weight: 65 })],
      buildImportSlotMap([]),
    );
    expect(errors).toHaveLength(0);
    expect(valid[0]).toMatchObject({ lift: "Wide-Grip CBL Curls", weight: 65 });
    expect(builtInLiftFor(valid[0]!.lift)?.id).toBe("wide-grip-cable-curl");
  });

  // #1555: a Power Clean or Good Morning max imports as the catalog lift's, under its own name.
  it.each([
    ["Power Clean", "power-clean"],
    ["Good Morning", "good-morning"],
    // #2058: Javorek's Barbell Complex 1.
    ["High-pull Snatch", "high-pull-snatch"],
    // #1824: the built-in 10×10's dumbbell lifts.
    ["Dumbbell Bench Press", "dumbbell-bench-press"],
    ["Dumbbell Lunge", "dumbbell-lunge"],
    // #2078
    ["Thruster", "thruster"],
    ["Battle Ropes", "battle-ropes"],
    // #2117
    ["Clean and Press", "clean-and-press"],
    // #2298: the strength-quality lifts.
    ["Cable Woodchop", "cable-woodchop"],
    ["Pallof Press", "pallof-press"],
    ["Landmine Rotation", "landmine-rotation"],
    ["Landmine Press", "landmine-press"],
    ["Medicine Ball Rotational Throw", "med-ball-rotational-throw"],
    ["Jump Squat", "jump-squat"],
    ["Broad Jump", "broad-jump"],
    ["Jump Shrug", "jump-shrug"],
    ["Plyometric Push-up", "plyometric-push-up"],
    ["Isometric Mid-Thigh Pull", "isometric-mid-thigh-pull"],
    ["Nordic Hamstring Curl", "nordic-hamstring-curl"],
    ["Copenhagen Adduction", "copenhagen-adduction"],
    ["Plank", "plank"],
    ["Push-up", "push-up"],
    ["Inverted Row", "inverted-row"],
    ["Dead Hang", "dead-hang"],
    ["Barbell Hold", "barbell-hold"],
    ["Bulgarian Split Squat", "bulgarian-split-squat"],
    ["Single-Leg Romanian Deadlift", "single-leg-rdl"],
    ["Suitcase Carry", "suitcase-carry"],
    // #2273
    ["Wrist Curl", "wrist-curl"],
    ["Reverse Wrist Curl", "reverse-wrist-curl"],
    // #2678: the rotational lifts for sport-specific focus, by name and by every alias.
    ["Cable Woodchopper", "cable-woodchop"],
    ["Woodchopper", "cable-woodchop"],
    ["Low-to-High Cable Lift", "low-to-high-cable-lift"],
    ["Cable Lift", "low-to-high-cable-lift"],
    ["Low-to-High Woodchop", "low-to-high-cable-lift"],
    ["Low-to-High Cable Woodchop", "low-to-high-cable-lift"],
    ["Landmine Rotational Press", "landmine-rotational-press"],
    ["Landmine Rotational Push Press", "landmine-rotational-press"],
    ["Rotational Landmine Press", "landmine-rotational-press"],
    ["Landmine Anti-Rotation Press", "landmine-anti-rotation-press"],
    ["Landmine Pallof Press", "landmine-anti-rotation-press"],
  ])("imports a %s max as the catalog lift %s's", (name, id) => {
    const { valid, errors } = validateTrainingMaxImport(
      [makeMax({ lift: name as TrainingMax["lift"], weight: 95 })],
      buildImportSlotMap([]),
    );
    expect(errors).toHaveLength(0);
    expect(valid[0]).toMatchObject({ lift: name, weight: 95 });
    expect(builtInLiftFor(valid[0]!.lift)?.id).toBe(id);
  });

  // #1559: the LG_Modified sheet's maxes import as the catalog lifts they name.
  it.each([
    ["Spider Curls", "spider-curl", 45],
    ["Reverse Lunge", "reverse-lunge", 115],
    ["Incline Bench P.", "incline-bench-press", 132.5],
  ])("imports a %s max as %s's", (name, id, weight) => {
    const { valid, errors } = validateTrainingMaxImport(
      [makeMax({ lift: name as TrainingMax["lift"], weight })],
      buildImportSlotMap([]),
    );
    expect(errors).toHaveLength(0);
    expect(valid[0]).toMatchObject({ weight });
    expect(builtInLiftFor(valid[0]!.lift)?.id).toBe(id);
  });
});
