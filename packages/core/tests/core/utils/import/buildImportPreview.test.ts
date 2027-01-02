import {
  buildLiftRecordsPreview,
  buildLiftRecordsPreviewSoft,
  buildTrainingMaxPreview,
  buildStrengthGoalPreview,
  buildProgramSpecPreview,
  latestTrainingMaxFirst,
  liftRecordLabel,
  parseTrainingMaxes,
  programSpecNaturalKey,
  trainingMaxRowKind,
  strengthGoalRowKind,
} from "@src/core";
import type {
  LiftRecord,
  TrainingMax,
  StrengthGoalEntry,
  LiftingProgramSpec,
} from "@src/core";
import type { LastSetPlan } from "@lifting-logbook/types";

const NO_CUSTOM_LIFTS = new Map<string, string>();
const CUSTOM_LIFTS = new Map([["custom-id", "Cable Curl"]]);

const liftRecord = (over: Partial<LiftRecord> = {}): LiftRecord => ({
  program: "p",
  macrocycleNum: 1,
  workoutNum: 1,
  date: new Date("2026-01-01"),
  lift: "back-squat",
  setNum: 1,
  weight: 100,
  reps: 5,
  notes: "",
  ...over,
});

describe("buildLiftRecordsPreview", () => {
  it("counts new rows as creates and existing natural keys as skips", () => {
    const existing = [liftRecord({ setNum: 1 })];
    const incoming = [liftRecord({ setNum: 1 }), liftRecord({ setNum: 2 })];
    const preview = buildLiftRecordsPreview(incoming, existing);
    expect(preview).toMatchObject({ creates: 1, updates: 0, skips: 1 });
  });

  it("reports how many skipped rows differ from the stored set (#1223)", () => {
    const existing = [liftRecord({ setNum: 1 })];
    expect(buildLiftRecordsPreview([liftRecord({ setNum: 1, weight: 999 })], existing).changed).toBe(1);
    expect(buildLiftRecordsPreview([liftRecord({ setNum: 1 })], existing).changed).toBe(0);
  });

  it("collapses duplicate keys within the file", () => {
    const incoming = [liftRecord({ setNum: 1 }), liftRecord({ setNum: 1 })];
    const preview = buildLiftRecordsPreview(incoming, []);
    expect(preview.creates).toBe(1);
    expect(preview.skips).toBe(1);
  });

  it("counts one set under two spellings in a file as a duplicate (#1191)", () => {
    const incoming = [liftRecord({ lift: "Calf Raises" }), liftRecord({ lift: "calf-raise" })];
    expect(buildLiftRecordsPreview(incoming, [])).toMatchObject({ creates: 1, skips: 1 });
  });

  it.each([
    ["weight", { weight: 110 }],
    ["reps", { reps: 8 }],
    ["occurrence", { occurrence: 1 }],
  ])("keeps two spellings in a file apart when the %s differs (#1191)", (_label, over) => {
    const incoming = [
      liftRecord({ lift: "Calf Raises" }),
      liftRecord({ lift: "calf-raise", ...over }),
    ];
    expect(buildLiftRecordsPreview(incoming, [])).toMatchObject({ creates: 2, skips: 0 });
  });

  it("counts a repeat under another spelling once, beside a different set on the same slot (#1191, #1199)", () => {
    // The first two differ in weight, so both are written; the third repeats the second.
    const incoming = [
      liftRecord({ lift: "calf-raise", weight: 100 }),
      liftRecord({ lift: "calf-raise", weight: 120 }),
      liftRecord({ lift: "Calf Raises", weight: 120 }),
    ];
    expect(buildLiftRecordsPreview(incoming, [])).toMatchObject({ creates: 2, skips: 1 });
  });

  it("does not treat a custom lift's name as another spelling (#1191)", () => {
    const incoming = [liftRecord({ lift: "Calf Thing" }), liftRecord({ lift: "calf-raise" })];
    expect(buildLiftRecordsPreview(incoming, [])).toMatchObject({ creates: 2, skips: 0 });
  });

  // Regression for issue #884: two sets sharing every field except date are
  // genuinely different records (e.g. a macrocycle-numbering reset reusing the
  // same macrocycle/workout/set combo years apart) and must both be creates, not
  // collapsed into one the way a true same-key duplicate is.
  it("treats rows with the same key but different dates as separate creates", () => {
    const incoming = [
      liftRecord({ setNum: 1, date: new Date("2025-12-16"), weight: 175, reps: 7 }),
      liftRecord({ setNum: 1, date: new Date("2024-01-12"), weight: 202.5, reps: 8 }),
    ];
    const preview = buildLiftRecordsPreview(incoming, []);
    expect(preview).toMatchObject({ creates: 2, skips: 0 });
  });
});

describe("buildLiftRecordsPreviewSoft", () => {
  it("counts incomplete and ambiguous rows as unresolved, not as creates (#1114)", () => {
    const preview = buildLiftRecordsPreviewSoft(
      {
        validRows: [
          { record: liftRecord(), rowIndex: 1 },
          { record: liftRecord({ setNum: 2 }), rowIndex: 2 },
        ],
        incomplete: [{ record: liftRecord({ setNum: 3 }), rowIndex: 3, errors: [] }],
        ambiguous: [{ record: liftRecord({ setNum: 4 }), rowIndex: 4, originalLift: "Mystery Lift" }],
        hardErrors: [],
        undated: [],
      },
      [liftRecord({ setNum: 2 })],
      NO_CUSTOM_LIFTS,
    );

    expect(preview).toMatchObject({ creates: 1, updates: 0, skips: 1, unresolved: 2 });
    expect(preview.deltas).toHaveLength(4);
  });

  // #1402: an incomplete row carries no `after`, so without its first error's message the Review
  // table can only say "incomplete" and the lifter can't tell a bad date from a missing weight.
  it("carries an incomplete row's first error message onto its delta (#1402)", () => {
    const preview = buildLiftRecordsPreviewSoft(
      {
        validRows: [],
        incomplete: [
          {
            record: liftRecord({ setNum: 1 }),
            rowIndex: 7,
            errors: [
              {
                row: 7,
                field: "date",
                code: "date-invalid",
                message: "Date 1969-12-31 must be after 1970-01-01 and no later than 2026-11-22",
              },
              { row: 7, field: "weight", code: "weight-invalid", message: "Weight is not a number" },
            ],
          },
          { record: liftRecord({ setNum: 2 }), rowIndex: 8, errors: [] },
        ],
        ambiguous: [],
        hardErrors: [],
        undated: [],
      },
      [],
      NO_CUSTOM_LIFTS,
    );

    expect(preview.deltas).toMatchObject([
      {
        key: "__incomplete_7",
        status: "incomplete",
        rowIndex: 7,
        message: "Date 1969-12-31 must be after 1970-01-01 and no later than 2026-11-22",
      },
      { key: "__incomplete_8", status: "incomplete", rowIndex: 8 },
    ]);
    // A row with no errors to report carries no message, rather than an undefined one:
    // `exactOptionalPropertyTypes` is on, so the property is omitted.
    expect(preview.deltas[1]).not.toHaveProperty("message");
  });

  it("labels a custom lift's create and skip rows by name, keeps the id in the key, and leaves other lifts alone (#1125)", () => {
    const preview = buildLiftRecordsPreviewSoft(
      {
        validRows: [
          { record: liftRecord({ lift: "custom-id", setNum: 1 }), rowIndex: 1 },
          { record: liftRecord({ lift: "custom-id", setNum: 2 }), rowIndex: 2 },
          { record: liftRecord({ setNum: 3 }), rowIndex: 3 },
        ],
        incomplete: [],
        ambiguous: [],
        hardErrors: [],
        undated: [],
      },
      [liftRecord({ lift: "custom-id", setNum: 2 })],
      CUSTOM_LIFTS,
    );

    const [created, skipped, builtIn] = preview.deltas;
    expect(created).toMatchObject({ kind: "create" });
    expect(created!.label).toMatch(/^Cable Curl · /);
    expect(created!.key).toContain("custom-id");
    expect(skipped).toMatchObject({ kind: "skip" });
    expect(skipped!.label).toMatch(/^Cable Curl · /);
    expect(builtIn!.label).toMatch(/^back-squat · /);
  });
});

describe("liftRecordLabel", () => {
  it("names the lift when the map knows it (#1162)", () => {
    expect(
      liftRecordLabel(
        liftRecord({ lift: "bench-press" }),
        new Map([["bench-press", "Bench Press"]]),
      ),
    ).toMatch(/^Bench Press · macrocycle 1 workout 1 set 1 \([A-Z][a-z]{2} \d{1,2}, \d{4}\)$/);
  });

  it("shows the stored value for a lift the map does not know, not a blank (#1162)", () => {
    expect(
      liftRecordLabel(liftRecord({ lift: "never-seen-lift" }), NO_CUSTOM_LIFTS),
    ).toMatch(/^never-seen-lift · /);
  });
});

describe("buildTrainingMaxPreview", () => {
  const tm = (lift: string, weight: number): TrainingMax => ({
    dateUpdated: new Date("2026-01-01"),
    lift,
    weight,
  });

  it("classifies create / update / skip by weight change", () => {
    const existing = [tm("squat", 300), tm("bench", 200)];
    const incoming = [tm("squat", 310), tm("bench", 200), tm("deadlift", 400)];
    const preview = buildTrainingMaxPreview(incoming, existing, NO_CUSTOM_LIFTS);
    expect(preview).toMatchObject({ creates: 1, updates: 1, skips: 1 });
    const update = preview.deltas.find((d) => d.kind === "update");
    expect(update).toMatchObject({ before: "300", after: "310" });
  });

  it("labels a custom lift by name and keeps its id in the key (#1125)", () => {
    const preview = buildTrainingMaxPreview(
      [tm("custom-id", 110)],
      [tm("custom-id", 100)],
      CUSTOM_LIFTS,
    );
    expect(preview.deltas).toEqual([
      { key: "custom-id", label: "Cable Curl", kind: "update", before: "100", after: "110", date: "2026-01-01" },
    ]);
  });

  // #1128: the wizard sends the date back at commit, so a stored max keeps the file's date.
  it("gives each row the day from its Date Updated", () => {
    const preview = buildTrainingMaxPreview(
      parseTrainingMaxes([
        ["Date Updated", "Lift", "Weight"],
        ["9/28/2026", "squat", 300],
        ["9/1/2026", "squat", 280],
      ]),
      [],
      NO_CUSTOM_LIFTS,
    );
    expect(preview.deltas.map((d) => d.date)).toEqual(["2026-09-28", "2026-09-01"]);
  });

  // #1117: two rows resolving to one lift, e.g. `OH Press-HV` and `OH Press`.
  describe("a lift named twice in the file", () => {
    const dated = (weight: number, date: string): TrainingMax => ({
      lift: "overhead-press",
      weight,
      dateUpdated: new Date(date),
    });
    const older = dated(95, "2024-01-01");
    const newer = dated(110, "2026-09-28");

    it.each([
      ["older row first", [older, newer]],
      ["newer row first", [newer, older]],
    ])("previews the most recent row and skips the other (%s)", (_name, incoming) => {
      const preview = buildTrainingMaxPreview(incoming, [], NO_CUSTOM_LIFTS);
      expect(preview).toMatchObject({ creates: 1, updates: 0, skips: 1 });
      expect(preview.deltas[0]).toMatchObject({
        key: "overhead-press",
        kind: "create",
        after: "110",
      });
      expect(preview.deltas[1]).toMatchObject({
        key: "overhead-press#1",
        kind: "skip",
        after: "95",
      });
    });

    it("compares the most recent row against the stored max", () => {
      const preview = buildTrainingMaxPreview([older, newer], [dated(110, "2025-01-01")], NO_CUSTOM_LIFTS);
      // 110 is already stored, so the newest row is a skip; the older 95 must not
      // read as an update that would lower the max.
      expect(preview).toMatchObject({ creates: 0, updates: 0, skips: 2 });
    });
  });
});

describe("latestTrainingMaxFirst", () => {
  const row = (lift: string, weight: number, date: string): TrainingMax => ({
    lift,
    weight,
    dateUpdated: new Date(date),
  });

  it("leaves rows with no duplicate lift in their original order", () => {
    const rows = [row("b", 1, "2026-01-01"), row("a", 2, "2024-01-01"), row("c", 3, "2025-01-01")];
    expect(latestTrainingMaxFirst(rows)).toEqual(rows);
  });

  it("keeps file order between rows dated the same day", () => {
    const first = row("a", 1, "2026-01-01");
    const second = row("a", 2, "2026-01-01");
    expect(latestTrainingMaxFirst([first, second])).toEqual([first, second]);
  });

  it("puts each lift's newest row ahead of every superseded row", () => {
    const oldA = row("a", 1, "2024-01-01");
    const b = row("b", 2, "2025-01-01");
    const midA = row("a", 3, "2025-01-01");
    const newA = row("a", 4, "2026-01-01");
    expect(latestTrainingMaxFirst([oldA, b, midA, newA])).toEqual([newA, b, oldA, midA]);
  });
});

describe("buildStrengthGoalPreview", () => {
  const goal = (lift: string, target: number): StrengthGoalEntry => ({
    lift,
    goalType: "absolute",
    target,
    unit: "lbs",
    updatedAt: new Date("2026-01-01"),
  });

  it("classifies create / update / skip by goal value", () => {
    const existing = [goal("squat", 400)];
    const incoming = [goal("squat", 405), goal("bench", 275)];
    const preview = buildStrengthGoalPreview(incoming, existing, NO_CUSTOM_LIFTS);
    expect(preview).toMatchObject({ creates: 1, updates: 1, skips: 0 });
  });

  it("gives each row its position, including a repeat of an earlier lift (#1123)", () => {
    const preview = buildStrengthGoalPreview([goal("squat", 400), goal("squat", 405)], [], NO_CUSTOM_LIFTS);
    expect(preview.deltas.map((d) => [d.key, d.rowIndex])).toEqual([
      ["squat", 1],
      ["squat#1", 2],
    ]);
  });

  it("labels a custom lift by name and keeps its id in the key (#1125)", () => {
    const preview = buildStrengthGoalPreview([goal("custom-id", 100)], [], CUSTOM_LIFTS);
    expect(preview.deltas[0]).toMatchObject({ key: "custom-id", label: "Cable Curl" });
  });
});

describe("buildProgramSpecPreview", () => {
  const spec = (over: Partial<LiftingProgramSpec> = {}): LiftingProgramSpec => ({
    week: 1,
    offset: 0,
    lift: "back-squat",
    increment: 5,
    order: 1,
    sets: 3,
    reps: 5,
    amrap: false,
    warmUpPct: ".5",
    wtDecrementPct: 0.1,
    activation: "",
    ...over,
  });

  it("gives each row its position (#1123)", () => {
    const preview = buildProgramSpecPreview([spec({ order: 1 }), spec({ order: 2 })], []);
    expect(preview.deltas.map((d) => d.rowIndex)).toEqual([1, 2]);
  });

  it("keys on week:offset:lift:order and detects config changes", () => {
    expect(programSpecNaturalKey(spec())).toBe("1:0:back-squat:1");
    const existing = [spec({ sets: 3 })];
    const incoming = [spec({ sets: 5 }), spec({ order: 2, lift: "bench-press" })];
    const preview = buildProgramSpecPreview(incoming, existing);
    expect(preview).toMatchObject({ creates: 1, updates: 1, skips: 0 });
  });

  it("treats an identical row as a skip", () => {
    const preview = buildProgramSpecPreview([spec()], [spec()]);
    expect(preview).toMatchObject({ creates: 0, updates: 0, skips: 1 });
  });

  // #1932: a column the summary doesn't show is named, with its value on each side.
  it("names a changed column the summary leaves out", () => {
    const delta = (incoming: Partial<LiftingProgramSpec>, stored: Partial<LiftingProgramSpec>) =>
      buildProgramSpecPreview([spec(incoming)], [spec(stored)]).deltas[0];

    // #1948: an unchanged summary is left off both sides.
    expect(delta({ loadPct: 0.7 }, { loadPct: 0.85 })).toMatchObject({
      before: "Load % 0.85",
      after: "Load % 0.7",
    });
    expect(delta({ modifications: ["belt", "paused"] }, {})).toMatchObject({
      before: "Modifications none",
      after: "Modifications belt;paused",
    });
    // A sets change alone reads as before; a column the file leaves out isn't named.
    expect(delta({ sets: 5 }, { loadPct: 0.85 })).toMatchObject({
      before: "3×5, warm-up 50%×5",
      after: "5×5, warm-up 50%×5",
    });
    // A changed summary stays on both sides beside a changed column.
    expect(delta({ sets: 5, loadPct: 0.7 }, { loadPct: 0.85 })).toMatchObject({
      before: "3×5, warm-up 50%×5, Load % 0.85",
      after: "5×5, warm-up 50%×5, Load % 0.7",
    });
  });

  // #1948: the review rows' labels and values.
  it("labels rows by week and day, and shows warm-ups as percentages", () => {
    const preview = buildProgramSpecPreview(
      [
        spec({ offset: 0, warmUpPct: "0.4,0.5,0.6" }),
        spec({ offset: 2, warmUpPct: "" }),
        spec({ offset: 3, warmUpPct: " , " }),
      ],
      [],
    );
    const [first, second, third] = preview.deltas;
    expect(first).toMatchObject({ label: "Week 1, Day 1 · back-squat (#1)", after: "3×5, warm-up 40%×5, 50%×4, 60%×3", week: 1 });
    expect(second).toMatchObject({ label: "Week 1, Day 3 · back-squat (#1)", after: "3×5" });
    expect(third?.after).toBe("3×5");
    expect(first?.label).not.toBe(second?.label);
  });

  // #2697: a ramp is named with its sets, and a warm-up of the training max says so, on a create
  // as on an update, where a basis change alone shows in the summary.
  it("names a ramp with its sets and says when a warm-up is of the training max", () => {
    const after = (incoming: Partial<LiftingProgramSpec>, stored: Partial<LiftingProgramSpec>[] = []) =>
      buildProgramSpecPreview([spec(incoming)], stored.map(spec)).deltas[0];

    expect(after({ warmUpPct: "Medium" })?.after).toBe("3×5, warm-up Medium (40%×5, 60%×3, 80%×2)");
    expect(after({ warmUpPct: "40x5, 50x4", warmUpBasis: "training_max" })?.after).toBe(
      "3×5, warm-up 40%×5, 50%×4 of the training max",
    );
    expect(after({ warmUpPct: "0.4,0.5", warmUpBasis: "training_max" }, [{ warmUpPct: "0.4,0.5" }])).toMatchObject({
      kind: "update",
      before: "3×5, warm-up 40%×5, 50%×4",
      after: "3×5, warm-up 40%×5, 50%×4 of the training max",
    });
    // A row with no warm-up whose basis alone changes still reads differently on each side.
    const noWarmUp = after({ warmUpPct: "", warmUpBasis: "top_set" }, [{ warmUpPct: "", warmUpBasis: "training_max" }]);
    expect(noWarmUp).toMatchObject({ kind: "update" });
    expect(noWarmUp?.before).not.toBe(noWarmUp?.after);
    // A new row from a file with no Warm-Up Of column takes the program's basis, as the commit stores it.
    expect(
      after({ offset: 2, warmUpPct: "Light" }, [{ warmUpPct: "Light", warmUpBasis: "training_max" }])?.after,
    ).toBe("3×5, warm-up Light (50%×5, 70%×3) of the training max");
  });

  // #1948: rows arrive in day order; the preview keeps each week's rows together.
  it("orders rows by week, keeping each week's days in order", () => {
    const preview = buildProgramSpecPreview(
      [
        spec({ week: 1, offset: 0 }),
        spec({ week: 2, offset: 0 }),
        spec({ week: 1, offset: 1 }),
        spec({ week: 2, offset: 1 }),
      ],
      [],
    );
    expect(preview.deltas.map((d) => d.label)).toEqual([
      "Week 1, Day 1 · back-squat (#1)",
      "Week 1, Day 2 · back-squat (#1)",
      "Week 2, Day 1 · back-squat (#1)",
      "Week 2, Day 2 · back-squat (#1)",
    ]);
    expect(preview.deltas.map((d) => d.rowIndex)).toEqual([1, 3, 2, 4]);
  });

  // #1947: a stored row with no week type is a training week, which a blank cell parses to.
  it("skips a stored row with no week type against a training row, and updates a changed one", () => {
    expect(buildProgramSpecPreview([spec({ weekType: "training" })], [spec()])).toMatchObject({ updates: 0, skips: 1 });
    expect(buildProgramSpecPreview([spec({ weekType: "training" })], [spec({ weekType: "deload" })])).toMatchObject({
      updates: 1,
      skips: 0,
    });
    const update = buildProgramSpecPreview([spec({ weekType: "deload", sets: 5 })], [spec()]).deltas[0];
    expect(update).toMatchObject({ before: "3×5, warm-up 50%×5, Week Type training", after: "5×5, warm-up 50%×5, Week Type deload" });
  });

  // #1526: a file with no `Load %` column keeps the stored value, so only a stated one can differ.
  it("updates on a changed or cleared load percentage, and skips a file without the column", () => {
    const stored = [spec({ loadPct: 0.85 })];
    expect(buildProgramSpecPreview([spec({ loadPct: 0.7 })], stored)).toMatchObject({ updates: 1, skips: 0 });
    expect(buildProgramSpecPreview([spec({ loadPct: null })], stored)).toMatchObject({ updates: 1, skips: 0 });
    expect(buildProgramSpecPreview([spec()], stored)).toMatchObject({ updates: 0, skips: 1 });
    expect(buildProgramSpecPreview([spec({ loadPct: null })], [spec()])).toMatchObject({ updates: 0, skips: 1 });
  });

  // #1527: the same for a holds-max setting, where a blank cell and a stored false both move the max.
  it("updates on a changed holds-max setting, and skips a file without the column", () => {
    const stored = [spec({ holdsMax: true })];
    expect(buildProgramSpecPreview([spec({ holdsMax: null })], stored)).toMatchObject({ updates: 1, skips: 0 });
    expect(buildProgramSpecPreview([spec()], stored)).toMatchObject({ updates: 0, skips: 1 });
    expect(buildProgramSpecPreview([spec({ holdsMax: true })], stored)).toMatchObject({ updates: 0, skips: 1 });
    expect(buildProgramSpecPreview([spec({ holdsMax: null })], [spec({ holdsMax: false })])).toMatchObject({ skips: 1 });
  });

  // #1739: the same for a row's group, which a file without the `Group` column keeps.
  it("updates on a changed or cleared group, and skips a file without the column", () => {
    const stored = [spec({ group: "A" })];
    expect(buildProgramSpecPreview([spec({ group: "B" })], stored)).toMatchObject({ updates: 1, skips: 0 });
    expect(buildProgramSpecPreview([spec({ group: null })], stored)).toMatchObject({ updates: 1, skips: 0 });
    expect(buildProgramSpecPreview([spec()], stored)).toMatchObject({ updates: 0, skips: 1 });
    expect(buildProgramSpecPreview([spec({ group: "A" })], stored)).toMatchObject({ updates: 0, skips: 1 });
  });

  // #1740: the same for a row's last-set plan, which a file without the `Last Set` column keeps.
  it("updates on a changed or cleared last-set plan, and skips a file without the column", () => {
    const drop: LastSetPlan = { style: "drop", stages: 2, reps: 8, dropPct: 20, rule: "first" };
    const stored = [spec({ lastSet: drop })];
    expect(buildProgramSpecPreview([spec({ lastSet: { ...drop, rule: "all" } })], stored)).toMatchObject({ updates: 1 });
    expect(buildProgramSpecPreview([spec({ lastSet: null })], stored)).toMatchObject({ updates: 1, skips: 0 });
    expect(buildProgramSpecPreview([spec()], stored)).toMatchObject({ updates: 0, skips: 1 });
    // The same plan with its fields in another order is the same plan.
    const { rule, style, ...rest } = drop;
    expect(buildProgramSpecPreview([spec({ lastSet: { rule, ...rest, style } })], stored)).toMatchObject({ skips: 1 });
  });
});

// The shared create/update/skip decision used by BOTH the preview builders above
// and the import-commit repository methods (issue #488), so the two can never
// disagree on a row's classification.
describe("trainingMaxRowKind", () => {
  it("returns create when the lift is absent", () => {
    expect(trainingMaxRowKind({ dateUpdated: new Date(), lift: "squat", weight: 300 }, new Map())).toBe("create");
  });
  it("returns skip when the weight is unchanged and update when it differs", () => {
    const existing = new Map([["squat", 300]]);
    expect(trainingMaxRowKind({ dateUpdated: new Date(), lift: "squat", weight: 300 }, existing)).toBe("skip");
    expect(trainingMaxRowKind({ dateUpdated: new Date(), lift: "squat", weight: 305 }, existing)).toBe("update");
  });
});

describe("strengthGoalRowKind", () => {
  const goal = (target: number): StrengthGoalEntry => ({
    lift: "squat",
    goalType: "absolute",
    target,
    unit: "lbs",
    updatedAt: new Date(),
  });

  it("returns create when the lift is absent", () => {
    expect(strengthGoalRowKind(goal(400), new Map())).toBe("create");
  });
  it("returns skip when the goal value is unchanged and update when it differs", () => {
    const existing = new Map([["squat", goal(400)]]);
    expect(strengthGoalRowKind(goal(400), existing)).toBe("skip");
    expect(strengthGoalRowKind(goal(410), existing)).toBe("update");
  });
});
