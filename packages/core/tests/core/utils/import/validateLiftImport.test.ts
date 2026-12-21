import { IMPORT_LIFT_ALIASES, LIFT_CATALOG, PRESET_BASE_SPECS, buildImportSlotMap, complexIdOf, builtInLiftFor, parseLiftRecords, validateLiftImport, validateLiftImportSoft } from "@src/core";
import { LiftRecord } from "@src/core/models";

/** Minimal slot map covering the fixture abbreviations we test against. */
const TEST_SLOT_MAP: Readonly<Record<string, string>> = {
  "Squat": "back-squat",
  "Bench P.": "bench-press",
  "Deadlift": "deadlift",
};

function makeRecord(overrides: Partial<LiftRecord> = {}): LiftRecord {
  return {
    program: "RPT",
    macrocycleNum: 1,
    workoutNum: 1,
    date: new Date("2025-01-01"),
    lift: "Squat" as LiftRecord["lift"],
    setNum: 1,
    weight: 200,
    reps: 5,
    notes: "",
    ...overrides,
  };
}

describe("validateLiftImport", () => {
  it("passes all valid rows and resolves lift abbreviations", () => {
    const records = [
      makeRecord({ lift: "Squat" as LiftRecord["lift"] }),
      makeRecord({ lift: "Bench P." as LiftRecord["lift"], setNum: 2 }),
    ];
    const { valid, errors } = validateLiftImport(records, TEST_SLOT_MAP);
    expect(errors).toHaveLength(0);
    expect(valid).toHaveLength(2);
    expect(valid[0]!.lift).toBe("back-squat");
    expect(valid[1]!.lift).toBe("bench-press");
  });

  it("keeps a complex and its round, and flags a round that isn't a whole number from 1 (#1494)", () => {
    const { valid, errors } = validateLiftImport(
      [
        makeRecord({ complex: "Complex 1A", complexRound: 2 }),
        makeRecord({ setNum: 2, complex: "Complex 1A" }),
        makeRecord({ setNum: 3, complex: "Complex 1A", complexRound: NaN }),
        makeRecord({ setNum: 4, complex: "Complex 1A", complexRound: 0 }),
      ],
      TEST_SLOT_MAP,
    );
    expect(valid.map((r) => [r.complex, r.complexRound])).toEqual([["Complex 1A", 2], ["Complex 1A", undefined]]);
    expect(errors.map((e) => [e.row, e.code])).toEqual([[3, "complex-round-invalid"], [4, "complex-round-invalid"]]);
  });

  it("rejects a row naming more modifications than the API allows a set (#1931)", () => {
    const ids = (n: number) => Array.from({ length: n }, (_, i) => `mod-${i}`);
    const { valid, errors } = validateLiftImport(
      [makeRecord({ modifications: ids(20) }), makeRecord({ setNum: 2, modifications: ids(21) })],
      TEST_SLOT_MAP,
    );
    expect(valid.map((r) => r.setNum)).toEqual([1]);
    expect(errors.map((e) => [e.row, e.code])).toEqual([[2, "modifications-invalid"]]);
  });

  it("rejects an amount that isn't a number from 0, or names a modification the set lacks (#2156)", () => {
    const { valid, errors } = validateLiftImport(
      [
        makeRecord({ modifications: ["vest"], modificationAmounts: { vest: 20 } }),
        makeRecord({ setNum: 2, modifications: ["vest"], modificationAmounts: { vest: -1 } }),
        makeRecord({ setNum: 3, modifications: ["vest"], modificationAmounts: { chains: 5 } }),
        makeRecord({ setNum: 4, modifications: ["vest"], modificationAmounts: { vest: NaN } }),
      ],
      TEST_SLOT_MAP,
    );
    expect(valid.map((r) => r.setNum)).toEqual([1]);
    expect(errors.map((e) => [e.row, e.code])).toEqual([
      [2, "modifications-invalid"],
      [3, "modifications-invalid"],
      [4, "modifications-invalid"],
    ]);
  });

  it("keeps a held set, and rejects a Holds Max? cell that isn't TRUE, FALSE or blank (#1578)", () => {
    const unreadable = { ...makeRecord({ setNum: 2 }), holdsMax: "yes" } as unknown as LiftRecord;
    const { valid, errors } = validateLiftImport([makeRecord({ holdsMax: true }), unreadable], TEST_SLOT_MAP);
    expect(valid.map((r) => r.holdsMax)).toEqual([true]);
    expect(errors.map((e) => [e.row, e.code, e.message])).toEqual([
      [2, "holds-max-invalid", "Holds Max? must be TRUE, FALSE, or blank"],
    ]);
  });

  it("keeps a set's group and stages, and rejects a group, style or stages it can't store (#1738)", () => {
    const raw = (overrides: object) => ({ ...makeRecord(), ...overrides }) as unknown as LiftRecord;
    const { valid, errors } = validateLiftImport(
      [
        makeRecord({ setGroup: "A", setStyle: "drop", stages: [{ weight: 150, reps: 8 }] }),
        raw({ setNum: 2, setGroup: "G".repeat(21) }),
        raw({ setNum: 3, setStyle: "cluster", stages: [{ weight: 200, reps: 2 }] }),
        raw({ setNum: 4, setStyle: "drop", stages: "200 for 3" }),
        makeRecord({ setNum: 5, setStyle: "drop", stages: [{ weight: 210, reps: 3 }] }),
        makeRecord({ setNum: 6, complex: "Bear", setGroup: "A" }),
      ],
      TEST_SLOT_MAP,
    );
    expect(valid.map((r) => [r.setGroup, r.setStyle, r.stages])).toEqual([["A", "drop", [{ weight: 150, reps: 8 }]]]);
    expect(errors.map((e) => [e.row, e.field, e.code])).toEqual([
      [2, "setGroup", "set-group-invalid"],
      [3, "setStyle", "set-style-invalid"],
      [4, "stages", "stages-invalid"],
      [5, "stages", "stages-invalid"],
      [6, "setGroup", "set-group-invalid"],
    ]);
  });

  // Workout #, Set # and Reps are integers in the database, so a fraction must fail the row in
  // the dry run and the preview as it would the commit, not reach the query (#1160).
  describe.each([
    ["workoutNum", "workout-num-invalid"],
    ["setNum", "set-num-invalid"],
    ["reps", "reps-invalid"],
  ] as const)("a fractional %s (#1160)", (field, code) => {
    const records = () => [makeRecord(), makeRecord({ setNum: 2, [field]: 5.5 })];
    const expected = [{ row: 2, field, code, message: expect.stringMatching(/whole number/) }];

    it("is a row error from the strict validator", () => {
      const { valid, errors } = validateLiftImport(records(), TEST_SLOT_MAP);
      expect(valid).toHaveLength(1);
      expect(errors).toEqual(expected);
    });

    it("makes the row incomplete in the soft validator", () => {
      const { validRows, incomplete } = validateLiftImportSoft(records(), TEST_SLOT_MAP);
      expect(validRows).toHaveLength(1);
      expect(incomplete).toEqual([{ record: expect.anything(), rowIndex: 2, errors: expected }]);
    });
  });

  it("flags a whole number too large for its column (#1160)", () => {
    const { errors } = validateLiftImport([makeRecord({ reps: 2 ** 31 })], TEST_SLOT_MAP);
    expect(errors).toMatchObject([{ row: 1, field: "reps", code: "reps-invalid" }]);
  });

  it("flags an unknown lift abbreviation", () => {
    const records = [makeRecord({ lift: "Cable Curls" as LiftRecord["lift"] })];
    const { valid, errors } = validateLiftImport(records, TEST_SLOT_MAP);
    expect(valid).toHaveLength(0);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatchObject({ row: 1, field: "lift", code: "unrecognized-lift" });
    expect(errors[0]!.message).toMatch(/Cable Curls/);
    // Regression guard (#911): the message must never leak internal jargon —
    // it's rendered verbatim by a caller with no interactive remap UI of its own.
    expect(errors[0]!.message).not.toMatch(/slot map/i);
  });

  // Regression guard (#911 review, second pass): a blank/missing lift value
  // must never render the interpolated 'undefined' isn't a recognized
  // exercise... message — the "unrecognized name" message is for a genuinely
  // typed-but-unknown name, not a missing Lift column, which would otherwise
  // produce that confusing message on every single row.
  it("flags an empty lift with a distinct 'no lift name' message, not the interpolated unrecognized-name one", () => {
    const records = [makeRecord({ lift: "" as LiftRecord["lift"] })];
    const { valid, errors } = validateLiftImport(records, TEST_SLOT_MAP);
    expect(valid).toHaveLength(0);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatchObject({ row: 1, field: "lift", code: "lift-empty" });
    expect(errors[0]!.message).not.toMatch(/undefined/);
    expect(errors[0]!.message).not.toMatch(/isn't a recognized lift/);
    expect(errors[0]!.message).toMatch(/no lift name/i);
  });

  it("flags a NaN weight", () => {
    const records = [makeRecord({ weight: NaN })];
    const { valid, errors } = validateLiftImport(records, TEST_SLOT_MAP);
    expect(valid).toHaveLength(0);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatchObject({ row: 1, field: "weight", code: "weight-invalid" });
  });

  it("flags a NaN reps", () => {
    const records = [makeRecord({ reps: NaN })];
    const { valid, errors } = validateLiftImport(records, TEST_SLOT_MAP);
    expect(errors.some((e) => e.field === "reps" && e.code === "reps-invalid")).toBe(true);
  });

  it("flags an invalid date", () => {
    const records = [makeRecord({ date: new Date("not-a-date") })];
    const { valid, errors } = validateLiftImport(records, TEST_SLOT_MAP);
    expect(valid).toHaveLength(0);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatchObject({ row: 1, field: "date", code: "date-invalid" });
  });

  describe("date range (#1316)", () => {
    const importDate = new Date("2026-11-17T15:00:00Z");

    it("rejects a row dated 1969-12-31, naming the row and the date", () => {
      const records = [makeRecord(), makeRecord({ date: new Date(Date.UTC(1969, 11, 31)) })];
      const { valid, errors } = validateLiftImport(records, TEST_SLOT_MAP, { importDate });
      expect(valid).toHaveLength(1);
      expect(errors).toHaveLength(1);
      expect(errors[0]).toMatchObject({ row: 2, field: "date", code: "date-invalid" });
      expect(errors[0]!.message).toMatch(/1969-12-31/);
    });

    it("rejects a row dated the day after the import date, naming the row and the date", () => {
      const records = [makeRecord({ date: new Date(Date.UTC(2026, 10, 18)) })];
      const { valid, errors } = validateLiftImport(records, TEST_SLOT_MAP, { importDate });
      expect(valid).toHaveLength(0);
      expect(errors).toHaveLength(1);
      expect(errors[0]).toMatchObject({ row: 1, field: "date", code: "date-invalid" });
      expect(errors[0]!.message).toMatch(/2026-11-18/);
    });

    it("accepts a row dated 1970-01-02 and one dated the import date", () => {
      const records = [
        makeRecord({ date: new Date(Date.UTC(1970, 0, 2)) }),
        makeRecord({ date: new Date(Date.UTC(2026, 10, 17)) }),
      ];
      const { valid, errors } = validateLiftImport(records, TEST_SLOT_MAP, { importDate });
      expect(errors).toHaveLength(0);
      expect(valid).toHaveLength(2);
    });

    // Review (soft) and the commit (strict) get the same importDate from the lifter's today,
    // so they must refuse the same rows (#1427).
    it("rejects the same boundary rows in the soft and the strict validator", () => {
      const lifterToday = new Date(Date.UTC(2026, 10, 23));
      const records = [
        makeRecord({ date: new Date(Date.UTC(1970, 0, 1)) }),
        makeRecord({ date: new Date(Date.UTC(1970, 0, 2)) }),
        makeRecord({ date: new Date(Date.UTC(2026, 10, 22)) }),
        makeRecord({ date: new Date(Date.UTC(2026, 10, 23)) }),
        makeRecord({ date: new Date(Date.UTC(2026, 10, 24)) }),
      ];
      const strictRows = validateLiftImport(records, TEST_SLOT_MAP, { importDate: lifterToday }).errors.map((e) => e.row);
      const softRows = validateLiftImportSoft(records, TEST_SLOT_MAP, { importDate: lifterToday }).incomplete.map(
        (r) => r.rowIndex,
      );
      expect(strictRows).toEqual([1, 5]);
      expect(softRows).toEqual(strictRows);
    });
  });

  it("flags a macrocycle number outside 0 to 1000 on its row, and accepts both ends", () => {
    const records = [
      makeRecord({ macrocycleNum: -1 }),
      makeRecord({ macrocycleNum: 0 }),
      makeRecord({ macrocycleNum: 1000 }),
      makeRecord({ macrocycleNum: 1001 }),
      makeRecord({ macrocycleNum: 2.5 }),
    ];
    const { valid, errors } = validateLiftImport(records, TEST_SLOT_MAP);
    expect(valid.map((r) => r.macrocycleNum)).toEqual([0, 1000]);
    expect(errors).toEqual(
      [1, 4, 5].map((row) => ({
        row,
        field: "macrocycleNum",
        code: "macrocycle-num-invalid",
        message: "Macrocycle # must be a whole number from 0 to 1000",
      })),
    );
  });

  it("assigns a distinct code per invalid numeric field (macrocycleNum, workoutNum, setNum)", () => {
    const records = [
      makeRecord({ macrocycleNum: NaN }),
      makeRecord({ workoutNum: NaN }),
      makeRecord({ setNum: NaN }),
    ];
    const { errors } = validateLiftImport(records, TEST_SLOT_MAP);
    expect(errors).toMatchObject([
      { row: 1, field: "macrocycleNum", code: "macrocycle-num-invalid" },
      { row: 2, field: "workoutNum", code: "workout-num-invalid" },
      { row: 3, field: "setNum", code: "set-num-invalid" },
    ]);
  });

  it("collects all errors across multiple bad rows", () => {
    const records = [
      makeRecord({ weight: NaN }),               // row 1: bad weight
      makeRecord({ lift: "Unknown" as LiftRecord["lift"], setNum: 2 }), // row 2: bad lift
    ];
    const { valid, errors } = validateLiftImport(records, TEST_SLOT_MAP);
    expect(valid).toHaveLength(0);
    expect(errors).toHaveLength(2);
    expect(errors.map((e) => e.row)).toEqual([1, 2]);
  });

  it("returns valid rows alongside errors (partial pass)", () => {
    const records = [
      makeRecord({ lift: "Squat" as LiftRecord["lift"] }),             // row 1: valid
      makeRecord({ weight: NaN, setNum: 2 }),                          // row 2: invalid
    ];
    const { valid, errors } = validateLiftImport(records, TEST_SLOT_MAP);
    expect(valid).toHaveLength(1);
    expect(valid[0]!.lift).toBe("back-squat");
    expect(errors).toHaveLength(1);
    expect(errors[0]!.row).toBe(2);
  });

  it("returns empty results for an empty input", () => {
    const { valid, errors } = validateLiftImport([], TEST_SLOT_MAP);
    expect(valid).toHaveLength(0);
    expect(errors).toHaveLength(0);
  });

  // Regression guard (#911 review, third pass): parity with
  // validateTrainingMaxImport/validateStrengthGoalImport, both of which
  // already trim — an untrimmed " Squat" previously failed the exact-case
  // slotMap lookup and read as unrecognized.
  it("trims whitespace before resolving a lift abbreviation", () => {
    const records = [makeRecord({ lift: " Squat " as LiftRecord["lift"] })];
    const { valid, errors } = validateLiftImport(records, TEST_SLOT_MAP);
    expect(errors).toHaveLength(0);
    expect(valid).toHaveLength(1);
    expect(valid[0]!.lift).toBe("back-squat");
  });

  it("treats a whitespace-only lift the same as a blank one", () => {
    const records = [makeRecord({ lift: "   " as LiftRecord["lift"] })];
    const { valid, errors } = validateLiftImport(records, TEST_SLOT_MAP);
    expect(valid).toHaveLength(0);
    expect(errors).toHaveLength(1);
    expect(errors[0]!.message).toMatch(/no lift name/i);
  });

  // Regression guard (#911 review, fourth pass): a genuinely missing Lift
  // COLUMN (as opposed to a present-but-blank cell) leaves r.lift undefined
  // — distinct from '' at the type level, and a bare cast + .trim() (the
  // third pass's own trim-for-parity fix) threw a TypeError on it instead of
  // falling through to the blank-lift branch, turning the exact case this
  // validator exists to handle gracefully into an unhandled 500.
  it("treats an undefined lift (a missing Lift column) the same as a blank one, without throwing", () => {
    const records = [makeRecord({ lift: undefined as unknown as LiftRecord["lift"] })];
    expect(() => validateLiftImport(records, TEST_SLOT_MAP)).not.toThrow();
    const { valid, errors } = validateLiftImport(records, TEST_SLOT_MAP);
    expect(valid).toHaveLength(0);
    expect(errors).toHaveLength(1);
    expect(errors[0]!.message).toMatch(/no lift name/i);
  });

  // Regression guard (#911 review): membership must be Object.hasOwn, not the `in`
  // operator, which walks the prototype chain — a lift string of "toString",
  // "constructor", or "__proto__" must fail like any other unrecognized name, not
  // silently resolve to an inherited Object.prototype member.
  describe("prototype-chain safety", () => {
    it.each(["toString", "constructor", "valueOf", "hasOwnProperty", "__proto__"])(
      "flags '%s' as an unrecognized lift rather than resolving it via the prototype chain",
      (liftStr) => {
        const records = [makeRecord({ lift: liftStr as LiftRecord["lift"] })];
        const { valid, errors } = validateLiftImport(records, TEST_SLOT_MAP);
        expect(valid).toHaveLength(0);
        expect(errors).toHaveLength(1);
        expect(errors[0]).toMatchObject({ row: 1, field: "lift", code: "unrecognized-lift" });
      },
    );
  });

  // #1116: a real sheet's "Incline Bench P." could not be remapped to the built-in.
  describe("against buildImportSlotMap", () => {
    const importMap = buildImportSlotMap([]);

    it("resolves every catalog lift's display name and id to that lift", () => {
      expect(LIFT_CATALOG.length).toBeGreaterThan(0);
      for (const lift of LIFT_CATALOG) {
        for (const form of [lift.name, lift.id]) {
          const records = [makeRecord({ lift: form as LiftRecord["lift"] })];
          const { valid, errors } = validateLiftImport(records, importMap);
          expect({ form, errors }).toEqual({ form, errors: [] });
          expect(builtInLiftFor(valid[0]!.lift)?.id).toBe(lift.id);
        }
      }
    });

    it("accepts every lift a preset names, and stores a preset's own name as written (#947)", () => {
      // A complex row (#1818) names a built-in complex, not a lift.
      const lifts = new Set(Object.values(PRESET_BASE_SPECS).flat().map((spec) => spec.lift).filter((lift) => complexIdOf(lift) === undefined));
      expect(lifts.size).toBeGreaterThan(0);
      for (const lift of lifts) {
        const { errors } = validateLiftImport([makeRecord({ lift: lift as LiftRecord["lift"] })], importMap);
        expect({ lift, errors }).toEqual({ lift, errors: [] });
      }
      const { valid } = validateLiftImport([makeRecord({ lift: "Calf Raises" as LiftRecord["lift"] })], importMap);
      expect(valid[0]!.lift).toBe("Calf Raises");
    });

    // #1499: the 2026 sheet's rows are recognized as Wide-Grip Cable Curl, so Review shows
    // them as that lift with nothing to remap, and they never fall back to Cable Curl.
    it("recognizes Wide-Grip CBL Curls as Wide-Grip Cable Curl", () => {
      expect(IMPORT_LIFT_ALIASES).toContain("Wide-Grip CBL Curls");
      const records = [makeRecord({ lift: "Wide-Grip CBL Curls" as LiftRecord["lift"] })];
      const { valid, errors } = validateLiftImport(records, importMap);
      expect(errors).toEqual([]);
      expect(valid[0]!.lift).toBe("Wide-Grip CBL Curls");
      expect(builtInLiftFor(valid[0]!.lift)?.id).toBe("wide-grip-cable-curl");
    });

    // #1555: the 2020–2021 complexes' Power Clean and Good Morning rows are catalog lifts at
    // Review, with nothing to remap, rather than names to create custom lifts for.
    it.each([
      ["Power Clean", "power-clean"],
      ["Good Morning", "good-morning"],
      // #2058: Javorek's Barbell Complex 1.
      ["High-pull Snatch", "high-pull-snatch"],
    ])("recognizes %s as the catalog lift %s", (name, id) => {
      expect(IMPORT_LIFT_ALIASES).toContain(name);
      const { valid, errors } = validateLiftImport([makeRecord({ lift: name as LiftRecord["lift"] })], importMap);
      expect(errors).toEqual([]);
      expect(valid[0]!.lift).toBe(name);
      expect(builtInLiftFor(valid[0]!.lift)?.id).toBe(id);
    });

    // #1559: the LG_Modified sheet's names are recognized at Review, with nothing to remap.
    it.each([
      ["Spider Curls", "spider-curl"],
      ["Reverse Lunge", "reverse-lunge"],
      ["Incline Bench P.", "incline-bench-press"],
    ])("recognizes %s as %s", (name, id) => {
      expect(IMPORT_LIFT_ALIASES).toContain(name);
      const { valid, errors } = validateLiftImport([makeRecord({ lift: name as LiftRecord["lift"] })], importMap);
      expect(errors).toEqual([]);
      expect(builtInLiftFor(valid[0]!.lift)?.id).toBe(id);
    });

    it("stores a catalog lift outside the slot map under the name a program uses", () => {
      for (const form of ["Incline Bench Press", "incline-bench-press"]) {
        const records = [makeRecord({ lift: form as LiftRecord["lift"] })];
        expect(validateLiftImport(records, importMap).valid[0]!.lift).toBe("Incline Bench Press");
      }
    });

    // #1824: the built-in 10×10's dumbbell lifts import as catalog lifts, by name or id.
    it.each([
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
      // #2678: the rotational lifts for sport-specific focus (aliases import as the name; see liftIdentity).
      ["Low-to-High Cable Lift", "low-to-high-cable-lift"],
      ["Landmine Rotational Press", "landmine-rotational-press"],
      ["Landmine Anti-Rotation Press", "landmine-anti-rotation-press"],
    ])("recognizes %s as the catalog lift %s", (name, id) => {
      for (const form of [name, id]) {
        const records = [makeRecord({ lift: form as LiftRecord["lift"] })];
        const { valid, errors } = validateLiftImport(records, importMap);
        expect(errors).toEqual([]);
        expect(valid).toHaveLength(1);
        expect(valid[0]!.lift).toBe(name);
        expect(builtInLiftFor(valid[0]!.lift)?.id).toBe(id);
      }
    });

    // #2678: an alias imports as typed and resolves to the catalog lift.
    it.each([
      ["Cable Woodchopper", "cable-woodchop"],
      ["Woodchopper", "cable-woodchop"],
      ["Cable Lift", "low-to-high-cable-lift"],
      ["Low-to-High Woodchop", "low-to-high-cable-lift"],
      ["Low-to-High Cable Woodchop", "low-to-high-cable-lift"],
      ["Landmine Rotational Push Press", "landmine-rotational-press"],
      ["Rotational Landmine Press", "landmine-rotational-press"],
      ["Landmine Pallof Press", "landmine-anti-rotation-press"],
    ])("imports the alias %s as the catalog lift %s", (alias, id) => {
      const { valid, errors } = validateLiftImport([makeRecord({ lift: alias as LiftRecord["lift"] })], importMap);
      expect(errors).toEqual([]);
      expect(valid).toHaveLength(1);
      expect(builtInLiftFor(valid[0]!.lift)?.id).toBe(id);
    });

    it("keeps resolving existing abbreviations to the same ids", () => {
      const expected = {
        "Bench P.": "bench-press",
        "BB Row": "barbell-row",
        "OH Press": "overhead-press",
        "CBL Curls": "cable-curl",
        "Squat": "back-squat",
      };
      for (const [abbreviation, id] of Object.entries(expected)) {
        const records = [makeRecord({ lift: abbreviation as LiftRecord["lift"] })];
        expect(validateLiftImport(records, importMap).valid[0]!.lift).toBe(id);
      }
    });
  });
});

describe("validateLiftImport — blank Reps cell (#1317)", () => {
  const table = (reps: string) => [
    ["Program", "Cycle #", "Workout #", "Date", "Lift", "Set #", "Weight", "Reps", "Notes"],
    ["RPT", "1", "1", "2025-01-01", "Squat", "1", "200", reps, ""],
  ];

  it("flags a blank Reps cell as a row error on the reps field", () => {
    const { valid, errors } = validateLiftImport(parseLiftRecords(table("")), TEST_SLOT_MAP);
    expect(valid).toHaveLength(0);
    expect(errors).toEqual([expect.objectContaining({ row: 1, field: "reps" })]);
  });

  it("keeps an explicit 0 reps as a valid missed set", () => {
    const { valid, errors } = validateLiftImport(parseLiftRecords(table("0")), TEST_SLOT_MAP);
    expect(errors).toHaveLength(0);
    expect(valid).toEqual([expect.objectContaining({ reps: 0 })]);
  });
});
