import {
  PRESET_BASE_SPECS,
  parseProgramSpecFlexible,
  BUILT_IN_KNOWN_PROGRAMS,
  BUILT_IN_MATCHED_PROGRAMS,
  KnownProgram,
  inferProgramFromLiftRecords,
  knownProgramFromSpec,
  liftKey,
  matchProgramForLifts,
} from '.';
import { rowWorkPcts, setRepsTarget, topSetNum } from '../constants/config';
import { matchProgramForKeys, programNameKey } from './programMatching';

const LIFTS_531 = ['Squat', 'Bench Press', 'Deadlift', 'Overhead Press'];
const LIFTS_LEANGAINS = [
  'Bench Press', 'Weighted Pull-ups', 'Incline DB Press', 'Cable Row',
  'Squat', 'Romanian Deadlift', 'Leg Curl', 'Calf Raises',
  'Overhead Press', 'Deadlift', 'Lateral Raises', 'Dips',
];
const LIFTS_RPT = [
  'Bench Press', 'Barbell Row', 'Overhead Press',
  'Squat', 'Romanian Deadlift', 'Calf Raises',
  'Deadlift', 'Weighted Pull-ups', 'Dips',
];

describe('PRESET_BASE_SPECS', () => {
  it('exposes 5-3-1, leangains, and rpt entries', () => {
    expect(Object.keys(PRESET_BASE_SPECS)).toContain('5-3-1');
    expect(Object.keys(PRESET_BASE_SPECS)).toContain('leangains');
    expect(Object.keys(PRESET_BASE_SPECS)).toContain('rpt');
  });

  // #1210: built-in programs stay on today's rule, whatever the lifter sets on a lift or as
  // their default, because the spec row wins inside a program.
  // #1825: the 10×10 and Boring But Big name their authors' rules on their rows. A new preset
  // fails here until its progressions are listed.
  it('tags every built-in preset row amrap_gated unless the row names its own', () => {
    const expected: Record<string, string[]> = {
      leangains: ['amrap_gated'],
      rpt: ['amrap_gated'],
      '5-3-1': ['amrap_gated'],
      'gvt-10x10': ['linear'],
      '531-bbb': ['percent_wave', 'manual'],
      'javorek-complexes': ['amrap_gated'],
    };
    expect(Object.keys(PRESET_BASE_SPECS).sort()).toEqual(Object.keys(expected).sort());
    for (const [id, spec] of Object.entries(PRESET_BASE_SPECS)) {
      expect(spec.length).toBeGreaterThan(0);
      expect([id, new Set(spec.map((row) => row.progression))]).toEqual([id, new Set(expected[id])]);
    }
  });

  it('5-3-1 covers the four main lifts across 3 weeks', () => {
    const spec = PRESET_BASE_SPECS['5-3-1'];
    expect(spec).toBeDefined();
    if (!spec) return;
    const lifts = [...new Set(spec.map((r) => r.lift))].sort();
    expect(lifts).toEqual([...LIFTS_531].sort());
    const weeks = [...new Set(spec.map((r) => r.week))].sort();
    expect(weeks).toEqual([1, 2, 3]);
  });

  it('leangains covers three workout days (offsets 0, 2, 4)', () => {
    const spec = PRESET_BASE_SPECS['leangains'];
    expect(spec).toBeDefined();
    if (!spec) return;
    const offsets = [...new Set(spec.map((r) => r.offset))].sort((a, b) => a - b);
    expect(offsets).toEqual([0, 2, 4]);
  });

  it('rpt covers three workout days (offsets 0, 2, 4)', () => {
    const spec = PRESET_BASE_SPECS['rpt'];
    expect(spec).toBeDefined();
    if (!spec) return;
    const offsets = [...new Set(spec.map((r) => r.offset))].sort((a, b) => a - b);
    expect(offsets).toEqual([0, 2, 4]);
  });

  it('rpt includes all 9 expected lifts', () => {
    const spec = PRESET_BASE_SPECS['rpt'];
    expect(spec).toBeDefined();
    if (!spec) return;
    const lifts = [...new Set(spec.map((r) => r.lift))].sort();
    expect(lifts).toEqual([...LIFTS_RPT].sort());
  });

  it('rpt compound RPT sets have amrap:true and wtDecrementPct:0.1', () => {
    const spec = PRESET_BASE_SPECS['rpt'];
    expect(spec).toBeDefined();
    if (!spec) return;
    const rptRows = spec.filter((r) => r.amrap === true);
    expect(rptRows.length).toBeGreaterThan(0);
    for (const row of rptRows) {
      expect(row.wtDecrementPct).toBe(0.1);
    }
  });

  it('rpt Calf Raises are straight sets with no decrement', () => {
    const spec = PRESET_BASE_SPECS['rpt'];
    expect(spec).toBeDefined();
    if (!spec) return;
    const calf = spec.find((r) => r.lift === 'Calf Raises');
    expect(calf).toBeDefined();
    expect(calf?.amrap).toBe(false);
    expect(calf?.wtDecrementPct).toBe(0);
  });

  // #973: the column names a movement; no built-in program has one.
  it('no built-in program names an activation movement', () => {
    const rows = Object.values(PRESET_BASE_SPECS).flat();
    expect(rows.length).toBeGreaterThan(0);
    expect(new Set(rows.map((r) => r.activation))).toEqual(new Set(['']));
  });
});

describe('parseProgramSpecFlexible', () => {
  const validRow = {
    week: 1, offset: 0, lift: 'Squat', increment: 5, order: 1,
    sets: 3, reps: 5, amrap: true, warmUpPct: '0.4,0.5,0.6',
    wtDecrementPct: 0.1, activation: 'compound',
  };

  it('returns null for an empty array', () => {
    expect(parseProgramSpecFlexible([])).toBeNull();
  });

  it('returns the typed array for valid rows', () => {
    const rows = PRESET_BASE_SPECS['5-3-1'];
    expect(rows).toBeDefined();
    if (!rows) return;
    expect(parseProgramSpecFlexible(rows)).toEqual(rows);
  });

  it('accepts amrap as a string', () => {
    expect(parseProgramSpecFlexible([{ ...validRow, amrap: 'true' }])).not.toBeNull();
  });

  it('returns null when a required field is missing', () => {
    const { lift: _omit, ...noLift } = validRow;
    expect(parseProgramSpecFlexible([noLift])).toBeNull();
  });

  it('returns null when a field has the wrong type', () => {
    expect(parseProgramSpecFlexible([{ ...validRow, week: '1' }])).toBeNull();
  });

  it('returns null if any row is invalid (fails fast)', () => {
    const rows = [validRow, { ...validRow, sets: 'three' }];
    expect(parseProgramSpecFlexible(rows)).toBeNull();
  });

  it('returns null for a null item in the array', () => {
    expect(parseProgramSpecFlexible([null])).toBeNull();
  });

  it('returns null for a primitive item in the array', () => {
    expect(parseProgramSpecFlexible(['string'])).toBeNull();
  });
});

describe('BUILT_IN_KNOWN_PROGRAMS', () => {
  it('knows each preset, its lifts and the length of one run', () => {
    const byId = new Map(BUILT_IN_KNOWN_PROGRAMS.map((p) => [p.id, p]));
    expect(byId.get('leangains')).toMatchObject({ workoutCount: 36, lengthWeeks: 12 });
    expect(byId.get('rpt')).toMatchObject({ workoutCount: 24, lengthWeeks: 8 });
    expect(byId.get('5-3-1')).toMatchObject({ workoutCount: 24, lengthWeeks: 12 });
    expect(byId.get('5-3-1')?.lifts.size).toBe(4);
  });

  it("expects each lift's sets in its author's order", () => {
    const byId = new Map(BUILT_IN_KNOWN_PROGRAMS.map((p) => [p.id, p]));
    // RPT and Leangains compounds fall from a top set; accessories are straight sets.
    expect(byId.get('rpt')?.setOrder.get(liftKey('Bench Press'))).toBe('descending');
    expect(byId.get('rpt')?.setOrder.get(liftKey('Calf Raises'))).toBe('straight');
    expect(byId.get('leangains')?.setOrder.get(liftKey('Incline DB Press'))).toBe('straight');
    // Wendler's 5/3/1 climbs to its top set, whatever the preset's rows say (#1086).
    expect(byId.get('5-3-1')?.setOrder.get(liftKey('Squat'))).toBe('ascending');
  });
});

describe('inferProgramFromLiftRecords', () => {
  it('returns null for an empty liftHistory', () => {
    expect(inferProgramFromLiftRecords([])).toBeNull();
  });

  it("returns '5-3-1' when history covers exactly those lifts", () => {
    expect(inferProgramFromLiftRecords(LIFTS_531)).toBe('5-3-1');
  });

  it('returns the smallest program containing every lift, not one the history covers', () => {
    // Squat and bench alone sit inside all three presets; 5-3-1 is the smallest.
    expect(inferProgramFromLiftRecords(['Squat', 'Bench Press'])).toBe('5-3-1');
    // Barbell Row is outside 5-3-1, so the four 5-3-1 lifts plus a row are RPT.
    expect(inferProgramFromLiftRecords([...LIFTS_531, 'Barbell Row'])).toBe('rpt');
  });

  it("returns 'leangains' when history covers all leangains lifts", () => {
    expect(inferProgramFromLiftRecords(LIFTS_LEANGAINS)).toBe('leangains');
  });

  it("returns 'rpt' when history covers exactly those lifts", () => {
    expect(inferProgramFromLiftRecords(LIFTS_RPT)).toBe('rpt');
  });

  it('returns null when no program contains every lift', () => {
    const combined = [...new Set([...LIFTS_LEANGAINS, ...LIFTS_RPT])];
    expect(inferProgramFromLiftRecords(combined)).toBeNull();
    expect(inferProgramFromLiftRecords(['Face Pull'])).toBeNull();
  });

  it('leaves out a lift in no built-in program, as import segmentation does', () => {
    expect(inferProgramFromLiftRecords(['Squat', 'Face Pull'])).toBe('5-3-1');
  });

  it('matches a lift under any of its spellings', () => {
    expect(inferProgramFromLiftRecords(['bench-press', 'Barbell Row'])).toBe('rpt');
  });

  // The 10x10 and Boring But Big stay out of matching (#1825, #1842): their lifts would make
  // these accessories known, so a 5/3/1 or RPT history with them would match BBB or nothing.
  it.each(['Lat Pulldown', 'Dumbbell Row', 'Front Squat', 'Cable Crunch'])(
    'keeps a 5/3/1 history with %s on 5/3/1',
    (accessory) => {
      expect(inferProgramFromLiftRecords([...LIFTS_531, accessory])).toBe('5-3-1');
    },
  );

  it('keeps an RPT history with Dumbbell Row on RPT', () => {
    expect(inferProgramFromLiftRecords([...LIFTS_RPT, 'Dumbbell Row'])).toBe('rpt');
  });

  it('never infers the 10x10 or Boring But Big from their own lifts', () => {
    for (const id of ['gvt-10x10', '531-bbb']) {
      const program = BUILT_IN_KNOWN_PROGRAMS.find((p) => p.id === id);
      expect(program).toBeDefined();
      expect(BUILT_IN_MATCHED_PROGRAMS.map((p) => p.id)).not.toContain(id);
      expect(inferProgramFromLiftRecords([...(program?.lifts ?? [])])).not.toBe(id);
    }
  });
});

describe('matchProgramForKeys', () => {
  const custom = (id: string, lifts: string[]): KnownProgram => ({
    id,
    name: id,
    lifts: new Set(lifts.map(liftKey)),
    workoutCount: 12,
    lengthWeeks: 4,
    setOrder: new Map(lifts.map((lift) => [liftKey(lift), 'descending'])),
  });
  const a = custom('a', ['Squat', 'Bench Press', 'Face Pull']);
  const b = custom('b', ['Squat', 'Bench Press', 'Barbell Row']);
  const keys = (lifts: string[]) => new Set(lifts.map(liftKey));

  it('gives a tie to the Source program when it is one of the tied programs', () => {
    expect(matchProgramForKeys(keys(['Squat']), [a, b], 'b')).toEqual({ program: b, tiedWith: ['a'], bySetOrder: false });
  });

  it('gives a tie to the first program otherwise, naming the rest', () => {
    expect(matchProgramForKeys(keys(['Squat']), [a, b], 'rpt')).toEqual({ program: a, tiedWith: ['b'], bySetOrder: false });
    expect(matchProgramForLifts(['Squat'], [a, b])).toEqual({ program: a, tiedWith: ['b'], bySetOrder: false });
  });

  it('prefers the program whose set order agrees with the most sessions over the smallest', () => {
    // Squat and bench fit 5-3-1 (smallest) and RPT; descending sets agree only with RPT.
    const squatBench = keys(['Squat', 'Bench Press']);
    const match = matchProgramForKeys(squatBench, BUILT_IN_KNOWN_PROGRAMS, undefined, new Map([['rpt', 3]]));
    expect(match).toMatchObject({ program: { id: 'rpt' }, bySetOrder: true });
    expect(matchProgramForKeys(squatBench, BUILT_IN_KNOWN_PROGRAMS)?.program.id).toBe('5-3-1');
  });
});

describe('programNameKey', () => {
  it('drops Latin accents but keeps the vowel signs that tell words apart in other scripts', () => {
    expect(programNameKey('Leangáins')).toBe('leangains');
    expect(programNameKey('5/3/1')).toBe(programNameKey('5-3-1'));
    expect(programNameKey('बल')).not.toBe(programNameKey('बाल'));
    expect(programNameKey('शक्ति')).not.toBe(programNameKey('शक्त'));
    expect(programNameKey('-')).toBe('');
  });
});

// Wendler's sets climb to the top set, which is the AMRAP set, and the 5/3/1 week is 5, 3 and 1+
// reps (#1819): each main row's sets in the order done, as percentages of the max, and their reps.
describe('the built-in 5/3/1 and Boring But Big climb to their top set (#1819)', () => {
  const mainRows = (id: string) =>
    (PRESET_BASE_SPECS[id] ?? []).filter((r) => ['Squat', 'Bench Press', 'Deadlift', 'Overhead Press'].includes(r.lift) && r.order <= 2 && r.wtDecrementPct > 0);
  type Row = (typeof PRESET_BASE_SPECS)[string][number];
  const only = (rows: Row[], lift: string, week: number): Row => {
    const found = rows.find((r) => r.lift === lift && r.week === week);
    if (!found) throw new Error(`no ${lift} row in week ${week}`);
    return found;
  };
  const plan = (r: Row) =>
    rowWorkPcts(r).map((pct, i) => [Math.round(pct * (r.loadPct ?? 1) * 100), setRepsTarget(r, i + 1)]);

  it.each(['5-3-1', '531-bbb'])('%s ascends on every main row, its AMRAP set last', (id) => {
    const rows = mainRows(id);
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) {
      expect(r.ascending).toBe(true);
      expect(topSetNum(r)).toBe(r.sets);
    }
  });

  it("plans BBB's three weeks and deload at Wendler's percentages, climbing, with 5, 3 and 1+ in week 3", () => {
    const squat = (week: number) => plan(only(mainRows('531-bbb'), 'Squat', week));
    expect(squat(1)).toEqual([[65, 5], [75, 5], [85, 5]]);
    expect(squat(2)).toEqual([[70, 3], [80, 3], [90, 3]]);
    expect(squat(3)).toEqual([[75, 5], [85, 3], [95, 1]]);
    expect(squat(4)).toEqual([[40, 5], [50, 5], [60, 5]]);
  });

  it('plans the built-in 5/3/1 week as 5, 3 and 1+ reps, climbing', () => {
    const week3 = mainRows('5-3-1').filter((r) => r.week === 3);
    expect(week3).toHaveLength(4);
    for (const r of week3) expect(plan(r).map(([, reps]) => reps)).toEqual([5, 3, 1]);
    const squat = plan(only(week3, 'Squat', 3));
    expect(squat.map(([pct]) => pct)).toEqual([80, 90, 100]);
  });
});

describe('knownProgramFromSpec', () => {
  const row = { week: 1 as const, offset: 0 };

  it('reads each lift set order from its wtDecrementPct and whether its row climbs (#1819)', () => {
    const spec = [
      { ...row, lift: 'Squat', wtDecrementPct: 0.1 },
      { ...row, lift: 'Leg Curl', wtDecrementPct: 0 },
    ];
    expect([...knownProgramFromSpec('x', spec).setOrder.values()]).toEqual(['descending', 'straight']);
    const climbing = spec.map((row) => ({ ...row, ascending: true }));
    expect([...knownProgramFromSpec('x', climbing).setOrder.values()]).toEqual(['ascending', 'straight']);
  });
});
