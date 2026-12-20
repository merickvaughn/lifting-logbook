import {
  FOCUS_STYLE_SPECS,
  MROUND,
  PRESET_BASE_SPECS,
  prescribe,
  recordLastSessions,
  rowWorkPcts,
  styleMaxFromSession,
  withStyleShape,
  withoutStaleLastReps,
  type LiftRecord,
} from '@src/core';
import { block, entry } from './focusFixtures';

const record = (lift: string, iso: string, weight: number, reps: number, setNum: number, workoutNum = 1): LiftRecord => ({
  program: 'p',
  macrocycleNum: 1,
  workoutNum,
  date: new Date(`${iso}T00:00:00.000Z`),
  lift,
  setNum,
  weight,
  reps,
  notes: '',
});
const session = (iso: string, sets: Array<[number, number]>, lift = 'Lateral Raise', workoutNum = 1) =>
  sets.map(([weight, reps], i) => record(lift, iso, weight, reps, i + 1, workoutNum));

const TODAY = '2026-10-20';

describe('focus styles copy their program rows (#2540)', () => {
  it('copies the reverse pyramid from the RPT program', () => {
    const rows = (PRESET_BASE_SPECS.rpt ?? []).filter((row) => row.amrap);
    expect(rows.length).toBeGreaterThan(0);
    const { row, share, rule } = FOCUS_STYLE_SPECS.reverse_pyramid;
    for (const program of rows) {
      expect(row).toMatchObject({
        sets: program.sets,
        reps: program.reps,
        wtDecrementPct: program.wtDecrementPct,
        amrap: true,
      });
      expect(program.progression).toBe(rule);
      expect(program.loadPct ?? 1).toBe(share);
    }
  });

  it("copies 10x10 from German Volume Training's ten-rep rows", () => {
    const rows = (PRESET_BASE_SPECS['gvt-10x10'] ?? []).filter((row) => row.reps === 10);
    expect(rows.length).toBeGreaterThan(0);
    const { row, share, rule } = FOCUS_STYLE_SPECS.ten_by_ten;
    for (const program of rows) {
      expect(row).toMatchObject({ sets: program.sets, reps: program.reps, wtDecrementPct: program.wtDecrementPct, amrap: false });
      expect(program.progression).toBe(rule);
      expect(program.loadPct).toBe(share);
    }
  });
});

describe('prescribe with a style (#2540)', () => {
  const rpt = entry('Lateral Raise', { style: 'reverse_pyramid', trainingMax: 100, sets: 3 });

  it("plans RPT's sets for the training max: the top set, then each 10% lighter, the top set all-out", () => {
    const row = PRESET_BASE_SPECS.rpt?.find((r) => r.amrap);
    expect(row).toBeDefined();
    const expected = rowWorkPcts(row ?? { sets: 0, reps: 0, wtDecrementPct: 0 }).map((pct) => MROUND(100 * pct, 2.5));
    expect(prescribe(block(), rpt, 3, 2.5, '2026-10-20', 0)).toEqual({
      progression: 'style',
      style: 'reverse_pyramid',
      sets: 3,
      reps: [6, 6, 6],
      weights: expected,
      amrapSet: 1,
      trainingMax: 100,
      lastReps: null,
      progressed: false,
    });
    expect(expected).toEqual([100, 90, 80]);
  });

  it('runs the style whatever the block progression is', () => {
    for (const progression of ['double', 'manual', 'percent_wave', 'rpe'] as const) {
      expect(prescribe(block({ progression }), rpt, 3, 2.5, '2026-10-20', 0)).toMatchObject({ progression: 'style', weights: [100, 90, 80] });
    }
  });

  it('raises the weights by the increment once the top set reached 6, and not before', () => {
    expect(prescribe(block(), { ...rpt, lastReps: [6, 5, 4] }, 3, 5, '2026-10-20', 0)).toMatchObject({ weights: [105, 95, 85], progressed: true });
    expect(prescribe(block(), { ...rpt, lastReps: [5, 8, 8] }, 3, 5, '2026-10-20', 0)).toMatchObject({ weights: [100, 90, 80], progressed: false });
  });

  it('keeps the top set first when the plan trims sets', () => {
    expect(prescribe(block(), rpt, 2, 2.5, '2026-10-20', 0)).toMatchObject({ sets: 2, weights: [100, 90], reps: [6, 6], amrapSet: 1 });
  });

  it('plans 10x10 at 2/3 of the max, and raises it only when every set reached 10', () => {
    const gvt = entry('Lateral Raise', { style: 'ten_by_ten', trainingMax: 150, sets: 10 });
    expect(prescribe(block(), gvt, 10, 5, '2026-10-20', 0)).toMatchObject({
      sets: 10,
      reps: Array(10).fill(10),
      weights: Array(10).fill(100),
      amrapSet: null,
    });
    expect(prescribe(block(), { ...gvt, lastReps: Array(10).fill(10) }, 10, 5, '2026-10-20', 0)).toMatchObject({
      weights: Array(10).fill(105),
      progressed: true,
    });
    expect(prescribe(block(), { ...gvt, lastReps: [...Array(9).fill(10), 9] }, 10, 5, '2026-10-20', 0)).toMatchObject({ progressed: false });
    expect(prescribe(block(), { ...gvt, lastReps: Array(9).fill(10) }, 10, 5, '2026-10-20', 0)).toMatchObject({ progressed: false });
  });

  it('reads an entry saved before styles existed as its block progression', () => {
    expect(prescribe(block(), entry('Lateral Raise'), 3, 2.5, '2026-10-20', 0)).toMatchObject({ progression: 'double', weight: 25 });
  });
});

describe('recording a style lift (#2540)', () => {
  const rpt = entry('Lateral Raise', { style: 'reverse_pyramid', trainingMax: 100 });

  it('records the max the session was done at and its reps, in a block of any progression', () => {
    const b = block({ progression: 'manual', pool: [rpt, entry('Face Pull')] });
    const pool = recordLastSessions(b, [...session('2026-10-12', [[100, 7], [90, 8], [80, 9]]), ...session('2026-10-12', [[20, 12]], 'Face Pull')], TODAY);
    expect(pool).toEqual([
      { ...rpt, trainingMax: 100, lastReps: [7, 8, 9], lastDate: '2026-10-12' },
      entry('Face Pull'),
    ]);
    const [lift] = pool ?? [];
    expect(lift && prescribe(b, lift, 3, 5, '2026-10-20', 0)).toMatchObject({ weights: [105, 95, 85], progressed: true });
  });

  it('records a 10x10 max as the weight over 2/3, which plans the same weight back', () => {
    const gvt = entry('Lateral Raise', { style: 'ten_by_ten', trainingMax: 150 });
    const [lift] = recordLastSessions(block({ pool: [gvt] }), session('2026-10-12', Array(10).fill([95, 10])), TODAY) ?? [];
    expect(lift?.trainingMax).toBe(142.5);
    expect(lift && prescribe(block(), lift, 10, 5, '2026-10-20', 0)).toMatchObject({ weights: Array(10).fill(100), progressed: true });
    expect(styleMaxFromSession('ten_by_ten', [100])).toBe(150);
  });

  it('leaves the max where it was after a logged deload week', () => {
    const b = block({ progression: 'manual', pool: [rpt] });
    const deloadWeek = (r: LiftRecord) => r.workoutNum === 2;
    const pool = recordLastSessions(
      b,
      [...session('2026-10-05', [[100, 5], [90, 6], [80, 6]]), ...session('2026-10-12', [[60, 6], [55, 6]], 'Lateral Raise', 2)],
      TODAY,
      deloadWeek,
    );
    expect(pool).toEqual([{ ...rpt, trainingMax: 100, lastReps: [5, 6, 6], lastDate: '2026-10-05' }]);
    expect(recordLastSessions(b, session('2026-10-12', [[60, 6]], 'Lateral Raise', 2), TODAY, deloadWeek)).toBeNull();
  });

  // Review of #2572: a day an overlap or the budget cut couldn't show whether every set reached 10.
  it('skips a 10x10 session with fewer sets than the style plans', () => {
    const gvt = entry('Lateral Raise', { style: 'ten_by_ten', trainingMax: 150 });
    const b = block({ pool: [gvt] });
    expect(recordLastSessions(b, session('2026-10-12', Array(9).fill([100, 10])), TODAY)).toBeNull();
    const [full] = recordLastSessions(b, session('2026-10-12', Array(10).fill([100, 10])), TODAY) ?? [];
    expect(full?.lastReps).toHaveLength(10);
  });

  it("leaves out the program's own sets of the lift, in any block", () => {
    const b = block({ area: 'Chest', progression: 'manual', pool: [rpt] });
    const program = (r: LiftRecord) => r.workoutNum === 2;
    const pool = recordLastSessions(
      b,
      [...session('2026-10-05', [[100, 6], [90, 7], [80, 8]]), ...session('2026-10-12', [[150, 5], [150, 5]], 'Lateral Raise', 2)],
      TODAY,
      undefined,
      program,
    );
    expect(pool).toEqual([{ ...rpt, trainingMax: 100, lastReps: [6, 7, 8], lastDate: '2026-10-05' }]);
  });

  it('reads sessions from its own last one when that is before the block, as a successor copied it', () => {
    const copied = { ...rpt, lastReps: [5, 6, 6], lastDate: '2026-09-20' };
    const [lift] = recordLastSessions(block({ pool: [copied] }), session('2026-09-27', [[120, 6], [110, 7], [95, 8]]), TODAY) ?? [];
    expect(lift).toMatchObject({ trainingMax: 120, lastDate: '2026-09-27' });
  });

  it('reads its sets and rep range from its style, whatever is stored', () => {
    expect(withStyleShape({ ...rpt, sets: 5, repsLow: 10, repsHigh: 12 })).toMatchObject({ sets: 3, repsLow: 6, repsHigh: 6 });
    expect(withStyleShape(entry('Face Pull'))).toEqual(entry('Face Pull'));
  });

  it('records nothing in a block of another progression without a style lift', () => {
    expect(recordLastSessions(block({ progression: 'manual', pool: [entry('Lateral Raise')] }), session('2026-10-12', [[25, 12]]), TODAY)).toBeNull();
  });

  it("drops a style lift's reps when its max is edited or its style changes", () => {
    const recorded = { ...rpt, lastReps: [6, 6, 6], lastDate: '2026-10-12' };
    expect(withoutStaleLastReps([recorded], [{ ...recorded, trainingMax: 110 }])[0]?.lastReps).toBeUndefined();
    expect(withoutStaleLastReps([recorded], [{ ...recorded, style: 'ten_by_ten' }])[0]?.lastReps).toBeUndefined();
    expect(withoutStaleLastReps([recorded], [{ ...recorded, weight: 99 }])[0]?.lastReps).toEqual([6, 6, 6]);
  });
});
