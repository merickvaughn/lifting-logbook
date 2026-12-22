import {
  PRESET_BASE_SPECS,
  PROGRAM_LENGTHS,
  baseSpecMesocycleWeeks,
  mesocycleWeekForProgramWeek,
  programLengthWeeks,
  expandSpecToLength,
  noScheduleWorkoutDateUTC,
  programWorkoutKeys,
  specRowsForWorkoutDay,
  weekTypeForDate,
  withLengthWeeks,
  withMacrocycleLength,
  programOwnLengthWeeks,
  macrocycleLengthStepWeeks,
  macrocycleLengthError,
} from '.';
import { LiftingProgramSpec } from '../models/LiftingProgramSpec';

const makeRow = (
  overrides: Partial<LiftingProgramSpec> = {},
): LiftingProgramSpec => ({
  week: 1,
  offset: 0,
  lift: 'Squat',
  increment: 5,
  order: 1,
  sets: 3,
  reps: 5,
  amrap: true,
  warmUpPct: '0.4,0.5,0.6',
  wtDecrementPct: 0.1,
  activation: 'compound',
  ...overrides,
});

// A synthetic 3-week block: 1 row per week, so tiling math is easy to assert.
const block3 = [
  makeRow({ week: 1, lift: 'A', reps: 5 }),
  makeRow({ week: 2, lift: 'A', reps: 3 }),
  makeRow({ week: 3, lift: 'A', reps: 1 }),
];

// A synthetic 1-week block with two rows (two lifts on one day).
const block1 = [
  makeRow({ week: 1, lift: 'A', offset: 0 }),
  makeRow({ week: 1, lift: 'B', offset: 2 }),
];

// ---------------------------------------------------------------------------
// PROGRAM_LENGTHS registry
// ---------------------------------------------------------------------------

describe('PROGRAM_LENGTHS', () => {
  it('advertises Leangains as a 12-week repeating (autoregulated) program', () => {
    expect(PROGRAM_LENGTHS['leangains']).toEqual({
      lengthWeeks: 12,
      mesocycleWeeks: 1,
      phaseStyle: 'repeating',
    });
  });

  it('advertises RPT as an 8-week repeating program', () => {
    expect(PROGRAM_LENGTHS['rpt']).toEqual({
      lengthWeeks: 8,
      mesocycleWeeks: 1,
      phaseStyle: 'repeating',
    });
  });

  it('advertises 5-3-1 as a 12-week structured (mesocycle) program', () => {
    expect(PROGRAM_LENGTHS['5-3-1']).toEqual({
      lengthWeeks: 12,
      mesocycleWeeks: 3,
      phaseStyle: 'mesocycle',
    });
  });

  it('each registry mesocycleWeeks matches its PRESET_BASE_SPECS block size', () => {
    for (const [program, meta] of Object.entries(PROGRAM_LENGTHS)) {
      const spec = PRESET_BASE_SPECS[program];
      expect(spec).toBeDefined();
      expect(baseSpecMesocycleWeeks(spec ?? [])).toBe(meta.mesocycleWeeks);
    }
  });

  it('each registry lengthWeeks is a whole multiple of its mesocycleWeeks', () => {
    // Tiling is cleanest when the program length is an exact number of blocks;
    // partial trailing blocks are supported but not intended for built-ins.
    for (const meta of Object.values(PROGRAM_LENGTHS)) {
      expect(meta.lengthWeeks % meta.mesocycleWeeks).toBe(0);
    }
  });

  it('registers a canonical length for every seeded preset', () => {
    // Any program with a PRESET_BASE_SPECS entry is schedulable/planable, so it
    // must also have a canonical length here — otherwise programLengthWeeks silently
    // falls back to the block size and the advertised length collapses (issue #680).
    // This is the reciprocal guard: adding a preset without a length fails loudly.
    for (const program of Object.keys(PRESET_BASE_SPECS)) {
      expect(PROGRAM_LENGTHS[program]).toBeDefined();
    }
  });

  it('every mesocycle program has a multi-week block', () => {
    // buildPhaseTemplate only renders per-mesocycle phases when phaseStyle==='mesocycle' AND
    // mesocycleWeeks>1; a mesocycle program with a 1-week block would silently degrade to a
    // single flat phase. Enforce the contract the plan renderer assumes.
    for (const meta of Object.values(PROGRAM_LENGTHS)) {
      if (meta.phaseStyle === 'mesocycle') expect(meta.mesocycleWeeks).toBeGreaterThan(1);
    }
  });
});

// ---------------------------------------------------------------------------
// baseSpecMesocycleWeeks
// ---------------------------------------------------------------------------

describe('baseSpecMesocycleWeeks', () => {
  it('returns 0 for an empty spec', () => {
    expect(baseSpecMesocycleWeeks([])).toBe(0);
  });

  it('returns the max week present in the block', () => {
    expect(baseSpecMesocycleWeeks(block1)).toBe(1);
    expect(baseSpecMesocycleWeeks(block3)).toBe(3);
  });

  it('matches the real Leangains (1) and 5-3-1 (3) presets', () => {
    expect(baseSpecMesocycleWeeks((PRESET_BASE_SPECS['leangains'] ?? []))).toBe(1);
    expect(baseSpecMesocycleWeeks((PRESET_BASE_SPECS['5-3-1'] ?? []))).toBe(3);
  });
});

// ---------------------------------------------------------------------------
// programLengthWeeks
// ---------------------------------------------------------------------------

describe('programLengthWeeks', () => {
  it('prefers the canonical registry length over the base-spec block size', () => {
    // Leangains preset is a 1-week block, but the canonical length is 12.
    expect(programLengthWeeks('leangains', (PRESET_BASE_SPECS['leangains'] ?? []))).toBe(12);
    expect(programLengthWeeks('rpt', (PRESET_BASE_SPECS['rpt'] ?? []))).toBe(8);
    expect(programLengthWeeks('5-3-1', (PRESET_BASE_SPECS['5-3-1'] ?? []))).toBe(12);
  });

  it('falls back to the base-spec block size for unregistered programs', () => {
    // Preserves the historical Math.max(...spec.week) behavior for custom programs.
    expect(programLengthWeeks('some-custom-uuid', block3)).toBe(3);
    expect(programLengthWeeks('some-custom-uuid', block1)).toBe(1);
  });

  it('returns 0 for an unregistered program with an empty spec', () => {
    expect(programLengthWeeks('unknown', [])).toBe(0);
  });

  // #1552: a custom program's rows carry the length the lifter set.
  it("uses a custom program's set length, carried on its rows", () => {
    expect(programLengthWeeks('some-custom-uuid', withLengthWeeks(block1, 12))).toBe(12);
    expect(programLengthWeeks('some-custom-uuid', withLengthWeeks(block3, 12))).toBe(12);
  });

  it('never runs a set length shorter than the block, so no spec week is dropped', () => {
    expect(programLengthWeeks('some-custom-uuid', withLengthWeeks(block3, 2))).toBe(3);
  });

  it("lets the registry win over a row-carried length for a built-in", () => {
    expect(programLengthWeeks('rpt', withLengthWeeks(PRESET_BASE_SPECS['rpt'] ?? [], 12))).toBe(8);
  });
});

// #2675: a length chosen for one macrocycle rides on its rows and outranks the program's own.
describe('a macrocycle length chosen in the wizard', () => {
  const bbb = PRESET_BASE_SPECS['531-bbb'] ?? [];
  const fiveThreeOne = PRESET_BASE_SPECS['5-3-1'] ?? [];

  it('outranks the registry for a built-in program', () => {
    expect(programLengthWeeks('leangains', withMacrocycleLength(PRESET_BASE_SPECS['leangains'] ?? [], 16))).toBe(16);
    expect(programLengthWeeks('5-3-1', withMacrocycleLength(fiveThreeOne, 6))).toBe(6);
  });

  it("outranks a custom program's own length", () => {
    expect(programLengthWeeks('some-custom-uuid', withMacrocycleLength(withLengthWeeks(block1, 12), 4))).toBe(4);
  });

  it('never runs shorter than the block', () => {
    expect(programLengthWeeks('some-custom-uuid', withMacrocycleLength(block3, 2))).toBe(3);
  });

  it('leaves the program length alone when none is chosen', () => {
    expect(programLengthWeeks('rpt', withMacrocycleLength(PRESET_BASE_SPECS['rpt'] ?? [], null))).toBe(8);
    expect(programOwnLengthWeeks('rpt', withMacrocycleLength(PRESET_BASE_SPECS['rpt'] ?? [], 20))).toBe(8);
  });

  it('numbers the workouts of the chosen length', () => {
    const own = programWorkoutKeys('5-3-1', fiveThreeOne).length;
    expect(programWorkoutKeys('5-3-1', withMacrocycleLength(fiveThreeOne, 6))).toHaveLength(own / 2);
  });

  it('steps in mesocycles for a mesocycle program and in weeks for a repeating one', () => {
    expect(macrocycleLengthStepWeeks('531-bbb', bbb)).toBe(4);
    expect(macrocycleLengthStepWeeks('leangains', PRESET_BASE_SPECS['leangains'] ?? [])).toBe(1);
    expect(macrocycleLengthStepWeeks('some-custom-uuid', block3)).toBe(3);
  });

  it('refuses a length below a block, above the limit, or not whole mesocycles', () => {
    expect(macrocycleLengthError('531-bbb', bbb, 8)).toBeNull();
    expect(macrocycleLengthError('531-bbb', bbb, 52)).toBeNull();
    expect(macrocycleLengthError('531-bbb', bbb, 2)).toMatch(/4 to 52 weeks/);
    expect(macrocycleLengthError('531-bbb', bbb, 10)).toMatch(/multiple of 4/);
    expect(macrocycleLengthError('5-3-1', fiveThreeOne, 52)).toMatch(/3 to 51 weeks/);
    expect(macrocycleLengthError('leangains', PRESET_BASE_SPECS['leangains'] ?? [], 53)).toMatch(/1 to 52/);
    expect(macrocycleLengthError('leangains', PRESET_BASE_SPECS['leangains'] ?? [], 1.5)).not.toBeNull();
    expect(macrocycleLengthError('some-custom-uuid', [], 4)).toMatch(/no workouts/);
  });
});

describe('withLengthWeeks', () => {
  it('copies the length onto every row without changing the input', () => {
    const rows = withLengthWeeks(block3, 12);
    expect(rows.map((r) => r.lengthWeeks)).toEqual([12, 12, 12]);
    expect(block3.every((r) => r.lengthWeeks === undefined)).toBe(true);
  });

  it.each([null, undefined])('leaves the rows without a length for %s', (length) => {
    expect(withLengthWeeks(block1, length).every((r) => !('lengthWeeks' in r))).toBe(true);
  });

  // The owner's case: a 1-week repeating block, length 12, numbers a 12-week macrocycle.
  it('numbers a 1-week custom block with length 12 across 12 weeks of workouts', () => {
    const keys = programWorkoutKeys('some-custom-uuid', withLengthWeeks(block1, 12));
    expect(keys).toHaveLength(24);
    expect(keys[keys.length - 1]).toEqual({ week: 12, offset: 2 });
    expect(programWorkoutKeys('some-custom-uuid', block1)).toHaveLength(2);
  });
});

// ---------------------------------------------------------------------------
// expandSpecToLength
// ---------------------------------------------------------------------------

describe('expandSpecToLength', () => {
  it('tiles a 1-week block across N weeks with contiguous week numbers', () => {
    const expanded = expandSpecToLength(block1, 12);
    const weeks = [...new Set(expanded.map((r) => r.week))];
    expect(weeks).toEqual(Array.from({ length: 12 }, (_, i) => i + 1));
    // Two rows per week × 12 weeks.
    expect(expanded).toHaveLength(24);
  });

  it('tiles a 3-week block across 12 weeks (4 mesocycles)', () => {
    const expanded = expandSpecToLength(block3, 12);
    expect(expanded).toHaveLength(12); // 1 row/week × 12
    expect(expanded.map((r) => r.week)).toEqual(
      Array.from({ length: 12 }, (_, i) => i + 1),
    );
  });

  it('repeats block-week attributes at the tiled position', () => {
    const expanded = expandSpecToLength(block3, 12);
    // block week 1 = reps 5, week 2 = reps 3, week 3 = reps 1; repeated every 3.
    const repsByWeek = new Map(expanded.map((r) => [r.week, r.reps]));
    expect(repsByWeek.get(1)).toBe(5);
    expect(repsByWeek.get(4)).toBe(5); // mesocycle 2, block week 1
    expect(repsByWeek.get(5)).toBe(3); // mesocycle 2, block week 2
    expect(repsByWeek.get(12)).toBe(1); // mesocycle 4, block week 3
  });

  it('includes a partial trailing block when length is not a whole multiple', () => {
    const expanded = expandSpecToLength(block3, 8);
    expect(expanded.map((r) => r.week)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    const repsByWeek = new Map(expanded.map((r) => [r.week, r.reps]));
    expect(repsByWeek.get(7)).toBe(5); // block week 1
    expect(repsByWeek.get(8)).toBe(3); // block week 2 (block week 3 truncated away)
  });

  it('preserves all non-week row fields', () => {
    const expanded = expandSpecToLength(block1, 3);
    const first = expanded[0];
    expect(first).toMatchObject({
      lift: 'A',
      offset: 0,
      increment: 5,
      order: 1,
      sets: 3,
      warmUpPct: '0.4,0.5,0.6',
      wtDecrementPct: 0.1,
      activation: 'compound',
    });
  });

  it('is a no-op (returns the same shape) when length equals the block size', () => {
    const expanded = expandSpecToLength(block3, 3);
    expect(expanded.map((r) => ({ week: r.week, reps: r.reps }))).toEqual([
      { week: 1, reps: 5 },
      { week: 2, reps: 3 },
      { week: 3, reps: 1 },
    ]);
  });

  it('returns [] for an empty base spec (zero-spec guard)', () => {
    expect(expandSpecToLength([], 12)).toEqual([]);
  });

  it('returns [] for a non-positive length', () => {
    expect(expandSpecToLength(block1, 0)).toEqual([]);
    expect(expandSpecToLength(block1, -3)).toEqual([]);
  });

  it('does not mutate the input rows', () => {
    const input = [makeRow({ week: 1, lift: 'A' })];
    const snapshot = JSON.stringify(input);
    expandSpecToLength(input, 5);
    expect(JSON.stringify(input)).toBe(snapshot);
  });

  it('expands the real Leangains preset to a full 12-week schedule', () => {
    const base = (PRESET_BASE_SPECS['leangains'] ?? []);
    const expanded = expandSpecToLength(base, 12);
    expect(baseSpecMesocycleWeeks(expanded)).toBe(12);
    // Same rows per week as the 1-week block, tiled 12×.
    expect(expanded).toHaveLength(base.length * 12);
  });
});

// ---------------------------------------------------------------------------
// mesocycleWeekForProgramWeek — inverse of expandSpecToLength's tiling (issue #740)
// ---------------------------------------------------------------------------

describe('mesocycleWeekForProgramWeek', () => {
  it('maps a program week back into a 3-week block (5-3-1 mesocycles)', () => {
    expect(mesocycleWeekForProgramWeek(1, 3)).toBe(1);
    expect(mesocycleWeekForProgramWeek(2, 3)).toBe(2);
    expect(mesocycleWeekForProgramWeek(3, 3)).toBe(3);
    expect(mesocycleWeekForProgramWeek(4, 3)).toBe(1); // mesocycle 2, block week 1
    expect(mesocycleWeekForProgramWeek(12, 3)).toBe(3);
  });

  it('is the identity for a 1-week repeating block', () => {
    expect(mesocycleWeekForProgramWeek(1, 1)).toBe(1);
    expect(mesocycleWeekForProgramWeek(12, 1)).toBe(1);
  });

  it('returns the program week unchanged when mesocycleWeeks <= 0 (empty spec)', () => {
    expect(mesocycleWeekForProgramWeek(5, 0)).toBe(5);
  });

  it('stays in lockstep with expandSpecToLength tiling', () => {
    // Every tiled row's program week must map back to the block week it came from
    // — this is the invariant the workouts controller relies on for planned lifts.
    // block3 encodes its block week in `reps` (wk1→5, wk2→3, wk3→1).
    const repsForMesocycleWeek: Record<number, number> = { 1: 5, 2: 3, 3: 1 };
    for (const row of expandSpecToLength(block3, 12)) {
      expect(row.reps).toBe(repsForMesocycleWeek[mesocycleWeekForProgramWeek(row.week, 3)]);
    }
  });
});

// ---------------------------------------------------------------------------
// specRowsForWorkoutDay — one workout day's rows, through the block (issue #1014)
// ---------------------------------------------------------------------------

describe('specRowsForWorkoutDay', () => {
  // Two days of a 1-week block, stored the way custom-program rows come back:
  // by week, then order — so the days interleave.
  const twoDays = [
    makeRow({ offset: 0, lift: 'Bench Press', order: 1 }),
    makeRow({ offset: 2, lift: 'Squat', order: 1 }),
    makeRow({ offset: 0, lift: 'Barbell Row', order: 2 }),
    makeRow({ offset: 2, lift: 'Deadlift', order: 2 }),
  ];
  const lifts = (rows: LiftingProgramSpec[]) => rows.map((r) => r.lift);

  it('returns only the requested day’s rows, not the whole week', () => {
    expect(lifts(specRowsForWorkoutDay(twoDays, 1, 2))).toEqual(['Squat', 'Deadlift']);
  });

  it('maps a later program week back into the block', () => {
    // A 1-week block repeats every week; a 3-week block repeats every mesocycle.
    expect(lifts(specRowsForWorkoutDay(twoDays, 9, 0))).toEqual(['Bench Press', 'Barbell Row']);
    // Program week 5 is the second mesocycle's week 2 (block3 encodes it as reps 3).
    expect(specRowsForWorkoutDay(block3, 5, 0).map((r) => [r.week, r.reps])).toEqual([[2, 3]]);
  });

  it('orders the day by `order`, not by storage order', () => {
    expect(lifts(specRowsForWorkoutDay([...twoDays].reverse(), 1, 0))).toEqual([
      'Bench Press',
      'Barbell Row',
    ]);
  });

  it('returns [] for an offset the block week does not train, or an empty spec', () => {
    expect(specRowsForWorkoutDay(twoDays, 1, 4)).toEqual([]);
    expect(specRowsForWorkoutDay([], 1, 0)).toEqual([]);
  });

  it('does not mutate or reorder its input', () => {
    const input = [...twoDays].reverse();
    const before = [...input];
    specRowsForWorkoutDay(input, 1, 0);
    expect(input).toEqual(before);
  });

  it('agrees with the tiled spec on every workout day of every preset', () => {
    // The Macrocycle Dashboard groups the *tiled* spec by (week, offset); the API and
    // the web resolve a workout's day from the *stored* block. They must name the
    // same lifts with the same prescription on every day, or a card and the
    // workout it opens disagree (issues #740, #1014). Reps differ by week in
    // 5-3-1, so comparing them also pins the right block week.
    const liftsAndReps = (rows: LiftingProgramSpec[]) => rows.map((r) => [r.lift, r.reps]);
    for (const [program, base] of Object.entries(PRESET_BASE_SPECS)) {
      const tiled = expandSpecToLength(base, programLengthWeeks(program, base));
      const keys = programWorkoutKeys(program, base);
      expect(keys.length).toBeGreaterThan(0);
      for (const { week, offset } of keys) {
        const card = tiled
          .filter((r) => r.week === week && r.offset === offset)
          .sort((a, b) => a.order - b.order);
        expect(liftsAndReps(specRowsForWorkoutDay(base, week, offset))).toEqual(liftsAndReps(card));
      }
    }
  });
});

// ---------------------------------------------------------------------------
// programWorkoutKeys — a macrocycle's one workoutNum ↔ (week, offset) numbering
// (issues #740, #1023)
// ---------------------------------------------------------------------------

describe('programWorkoutKeys', () => {
  it('returns distinct (week, offset) keys ordered by week then offset', () => {
    // Rows deliberately out of order, with duplicate (week, offset) pairs and
    // multiple lifts sharing a workout day. An unregistered program runs its own
    // 2-week block once, so nothing is tiled here.
    const spec = [
      makeRow({ week: 2, offset: 3, lift: 'A' }),
      makeRow({ week: 1, offset: 3, lift: 'B' }),
      makeRow({ week: 1, offset: 0, lift: 'C' }),
      makeRow({ week: 1, offset: 0, lift: 'D' }), // duplicate key with row C
      makeRow({ week: 2, offset: 0, lift: 'E' }),
    ];
    expect(programWorkoutKeys('my-custom', spec)).toEqual([
      { week: 1, offset: 0 },
      { week: 1, offset: 3 },
      { week: 2, offset: 0 },
      { week: 2, offset: 3 },
    ]);
  });

  it('indexes workoutNum → (week, offset) across a tiled Leangains block', () => {
    // The web grid (buildWorkoutDays), the workout endpoint and schedule
    // generation all number workouts here, so this is the contract that keeps a
    // Dashboard card's workoutNum aligned with the workout it opens.
    const keys = programWorkoutKeys('leangains', PRESET_BASE_SPECS['leangains'] ?? []);
    expect(keys).toHaveLength(36); // 12 weeks × 3 offsets {0,2,4}
    expect(keys[0]).toEqual({ week: 1, offset: 0 });
    expect(keys[3]).toEqual({ week: 2, offset: 0 }); // workoutNum 4 → week 2
    expect(keys[35]?.week).toBe(12);
  });

  it('tiles the stored block to the canonical length before numbering', () => {
    const base = PRESET_BASE_SPECS['5-3-1'] ?? [];
    const keys = programWorkoutKeys('5-3-1', base);
    // 12 weeks × 2 days {0, 3}, though the stored block is only 3 weeks.
    expect(keys).toHaveLength(24);
    expect(keys.slice(0, 4)).toEqual([
      { week: 1, offset: 0 },
      { week: 1, offset: 3 },
      { week: 2, offset: 0 },
      { week: 2, offset: 3 },
    ]);
    expect(keys[23]).toEqual({ week: 12, offset: 3 });
  });

  it('numbers every day of the tiled program once, in week-then-offset order, for every preset', () => {
    // Derived independently of the implementation: the distinct (week, offset)
    // pairs of the program tiled to its canonical length, sorted.
    for (const [program, base] of Object.entries(PRESET_BASE_SPECS)) {
      const days = new Set(
        expandSpecToLength(base, programLengthWeeks(program, base)).map((r) => `${r.week}:${r.offset}`),
      );
      const expected = [...days]
        .map((key) => key.split(':').map(Number) as [number, number])
        .sort(([wa, oa], [wb, ob]) => wa - wb || oa - ob)
        .map(([week, offset]) => ({ week, offset }));
      expect(expected.length).toBeGreaterThan(0);
      expect(programWorkoutKeys(program, base)).toEqual(expected);
    }
  });

  it('numbers a custom program by its own block, whatever offsets each week trains', () => {
    // Imported specs can train different days in different weeks. Each program
    // day still gets one number, so no workout lands on a day the week lacks.
    const uneven = [
      makeRow({ week: 1, offset: 0 }),
      makeRow({ week: 1, offset: 2 }),
      makeRow({ week: 1, offset: 4 }),
      makeRow({ week: 2, offset: 0 }),
      makeRow({ week: 2, offset: 3 }),
    ];
    expect(programWorkoutKeys('my-custom', uneven)).toEqual([
      { week: 1, offset: 0 },
      { week: 1, offset: 2 },
      { week: 1, offset: 4 },
      { week: 2, offset: 0 },
      { week: 2, offset: 3 },
    ]);
  });

  it('returns [] for an empty spec', () => {
    expect(programWorkoutKeys('5-3-1', [])).toEqual([]);
  });
});

describe('noScheduleWorkoutDateUTC', () => {
  const macrocycleStart = new Date('2026-04-20T00:00:00.000Z'); // a Monday, UTC midnight
  const iso = (d: Date) => d.toISOString().slice(0, 10);

  it('week 1 is macrocycleStart + offset (no week term)', () => {
    expect(iso(noScheduleWorkoutDateUTC(macrocycleStart, 1, 0))).toBe('2026-04-20');
    expect(iso(noScheduleWorkoutDateUTC(macrocycleStart, 1, 2))).toBe('2026-04-22');
  });

  it('advances a full 7 days per program week: (week-1)*7 + offset', () => {
    expect(iso(noScheduleWorkoutDateUTC(macrocycleStart, 2, 0))).toBe('2026-04-27'); // +7
    expect(iso(noScheduleWorkoutDateUTC(macrocycleStart, 3, 4))).toBe('2026-05-08'); // +14+4
    expect(iso(noScheduleWorkoutDateUTC(macrocycleStart, 12, 0))).toBe('2026-07-06'); // +77
  });

  it('returns a fresh UTC-midnight Date and does not mutate the input', () => {
    const out = noScheduleWorkoutDateUTC(macrocycleStart, 2, 0);
    expect(out.getUTCHours()).toBe(0);
    expect(iso(macrocycleStart)).toBe('2026-04-20'); // input unchanged
  });

  it('is the date-side companion to programWorkoutKeys — one date per tiled workoutNum', () => {
    // buildWorkoutDays (web card) and toWorkoutResponse (API detail) both resolve a
    // workoutNum to its (week, offset) via programWorkoutKeys, then feed it to this
    // helper, so this is the single contract that keeps a card's date aligned with
    // the workout it opens (issue #745).
    const keys = programWorkoutKeys('leangains', PRESET_BASE_SPECS['leangains'] ?? []);
    expect(keys[3]).toEqual({ week: 2, offset: 0 }); // workoutNum 4 → week 2, offset 0
    // …and that (week, offset) yields the card/detail date macrocycleStart + 7.
    expect(iso(noScheduleWorkoutDateUTC(macrocycleStart, 2, 0))).toBe('2026-04-27');
  });
});

// ---------------------------------------------------------------------------
// weekTypeForDate
// ---------------------------------------------------------------------------

describe('weekTypeForDate', () => {
  // Moved from jsUtil.test.ts (#354's coverage) when the function moved here (#1028).
  // A 3-week block tagged training / test / deload, one day a week.
  const tagged = [
    makeRow({ week: 1, weekType: 'training' }),
    makeRow({ week: 2, weekType: 'test' }),
    makeRow({ week: 3, weekType: 'deload' }),
  ];
  const start = new Date(Date.UTC(2026, 0, 5));
  const day = (n: number) => new Date(Date.UTC(2026, 0, 5 + n));
  const unscheduled = { scheduled: [], overrides: new Map<number, Date>() };
  // `tagged` trains one day a week, so workout N is program week N; this schedule
  // dates two of them a week.
  const twiceAWeek = [1, 2, 3, 4, 5, 6].map((workoutNum) => ({
    workoutNum,
    scheduledDate: day((workoutNum - 1) * 3),
  }));

  it("returns the matching week's weekType when today is within the block", () => {
    expect(weekTypeForDate('5-3-1', start, tagged, unscheduled, day(7))).toBe('test');
  });

  it('maps a program week past the block through its block week, not the last week', () => {
    // Program week 5 tiles from block week 2; clamping read week 3's 'deload'.
    expect(weekTypeForDate('5-3-1', start, tagged, unscheduled, day(28))).toBe('test');
    // Program week 4 starts block week 1 again.
    expect(weekTypeForDate('5-3-1', start, tagged, unscheduled, day(21))).toBe('training');
  });

  it("holds the program's last week once the program has ended", () => {
    // 5-3-1 runs 12 weeks; week 12 tiles from block week 3.
    expect(weekTypeForDate('5-3-1', start, tagged, unscheduled, day(7 * 30))).toBe('deload');
  });

  it("takes the week of the schedule's latest workout on or before today", () => {
    // Training twice a week reaches program week 3 in calendar week 2.
    const dates = { scheduled: twiceAWeek, overrides: new Map<number, Date>() };
    expect(weekTypeForDate('5-3-1', start, tagged, dates, day(7))).toBe('deload');
    expect(weekTypeForDate('5-3-1', start, tagged, dates, day(4))).toBe('test');
    // Before the first workout, the first one's week.
    expect(weekTypeForDate('5-3-1', start, tagged, dates, day(-2))).toBe('training');
  });

  it('dates a rescheduled workout by its override', () => {
    // Workout 3 moved to day 20: on day 7 the latest workout done is workout 2.
    const dates = { scheduled: twiceAWeek, overrides: new Map([[3, day(20)]]) };
    expect(weekTypeForDate('5-3-1', start, tagged, dates, day(7))).toBe('test');
  });

  it("ignores a scheduled row past the program's last day", () => {
    // A row saved before #1023 can date a workout the program doesn't have.
    const dates = {
      scheduled: [...twiceAWeek, { workoutNum: 13, scheduledDate: day(1) }],
      overrides: new Map<number, Date>(),
    };
    expect(weekTypeForDate('5-3-1', start, tagged, dates, day(4))).toBe('test');
  });

  it("returns 'training' fallback when the matched week has no weekType set", () => {
    expect(weekTypeForDate('5-3-1', start, [makeRow()], unscheduled, start)).toBe('training');
  });

  it("returns 'training' fallback when no spec entry matches the computed week", () => {
    expect(weekTypeForDate('5-3-1', start, [], unscheduled, start)).toBe('training');
  });
});
