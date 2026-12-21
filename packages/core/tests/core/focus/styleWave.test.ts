import {
  defaultWaveRaise,
  FOCUS_STYLE_SPECS,
  PRESET_BASE_SPECS,
  prescribe,
  recordLastSessions,
  waveRaiseOf,
  waveWeek,
  withStyleShape,
  withWaveStarts,
  type LiftRecord,
} from '@src/core';
import { block, entry } from './focusFixtures';

const record = (iso: string, weight: number, reps: number, setNum: number): LiftRecord => ({
  program: 'p',
  macrocycleNum: 1,
  workoutNum: 1,
  date: new Date(`${iso}T00:00:00.000Z`),
  lift: 'Lateral Raise',
  setNum,
  weight,
  reps,
  notes: '',
});
const session = (iso: string, sets: Array<[number, number]>) => sets.map(([weight, reps], i) => record(iso, weight, reps, i + 1));

// A Monday, so each wave week runs Monday to Sunday.
const WAVE_START = '2026-10-05';
const wave = (overrides = {}) => entry('Lateral Raise', { style: 'wave_531', trainingMax: 100, sets: 3, waveStart: WAVE_START, ...overrides });

describe('the 5/3/1 wave copies its program rows (#2570)', () => {
  it("copies each week from the 5/3/1 program's main lift, in order", () => {
    const rows = (PRESET_BASE_SPECS['531-bbb'] ?? []).filter((row) => row.order === 1 && row.lift === 'Overhead Press');
    expect(rows).toHaveLength(4);
    const { weeks, rule } = FOCUS_STYLE_SPECS.wave_531;
    expect(rule).toBe('wave');
    expect(weeks).toHaveLength(4);
    rows.forEach((program, i) => {
      const week = weeks?.[i];
      expect(week?.row).toMatchObject({
        sets: program.sets,
        reps: program.reps,
        wtDecrementPct: program.wtDecrementPct,
        ascending: program.ascending,
        amrap: program.amrap,
      });
      expect(week?.row.setReps ?? null).toEqual(program.setReps ?? null);
      expect(week?.share).toBe(program.loadPct);
    });
  });

  it('stores a wave lift with three sets of five', () => {
    expect(withStyleShape(wave({ sets: 5, repsLow: 10, repsHigh: 12 }))).toMatchObject({ sets: 3, repsLow: 5, repsHigh: 5 });
  });
});

describe('waveWeek', () => {
  it('counts whole weeks from the start, four to a wave', () => {
    expect(waveWeek(WAVE_START, '2026-10-05')).toBe(1);
    expect(waveWeek(WAVE_START, '2026-10-11')).toBe(1);
    expect(waveWeek(WAVE_START, '2026-10-12')).toBe(2);
    expect(waveWeek(WAVE_START, '2026-10-26')).toBe(4);
    expect(waveWeek(WAVE_START, '2026-11-02')).toBe(1);
  });

  it('plans week 1 for a day before the start', () => {
    expect(waveWeek(WAVE_START, '2026-09-30')).toBe(1);
  });
});

describe('prescribe for the 5/3/1 wave (#2570)', () => {
  const plan = (day: string, overrides = {}) => prescribe(block(), wave(overrides), 3, 2.5, day);

  it("plans week 1: three sets of five up to 85% of the max, the last all-out", () => {
    expect(plan('2026-10-07')).toMatchObject({ reps: [5, 5, 5], weights: [65, 75, 85], amrapSet: 3, waveWeek: 1, trainingMax: 100 });
  });

  it('plans week 2: three sets of three up to 90%', () => {
    expect(plan('2026-10-14')).toMatchObject({ reps: [3, 3, 3], weights: [70, 80, 90], amrapSet: 3, waveWeek: 2 });
  });

  it('plans week 3: 5, 3 and 1 up to 95%', () => {
    expect(plan('2026-10-21')).toMatchObject({ reps: [5, 3, 1], weights: [75, 85, 95], amrapSet: 3, waveWeek: 3 });
  });

  it('plans week 4, the deload: three sets of five at 40, 50 and 60%, none all-out', () => {
    expect(plan('2026-10-28')).toMatchObject({ reps: [5, 5, 5], weights: [40, 50, 60], amrapSet: null, waveWeek: 4 });
  });

  it('starts the next wave after the deload', () => {
    expect(plan('2026-11-04')).toMatchObject({ waveWeek: 1, weights: [65, 75, 85] });
  });

  it('plans week 1 with no wave start', () => {
    expect(plan('2026-10-21', { waveStart: undefined })).toMatchObject({ waveWeek: 1 });
  });

  // The max was raised to 105 when the 5/3/1 week's session on 2026-10-21 was recorded.
  const raised = { trainingMax: 105, lastDate: '2026-10-21', lastReps: [5, 3, 1] };

  it("plans the rest of the wave from the max before its 5/3/1 week's raise", () => {
    expect(plan('2026-10-23', raised)).toMatchObject({ waveWeek: 3, weights: [75, 85, 95], trainingMax: 105 });
    expect(plan('2026-10-28', raised)).toMatchObject({ waveWeek: 4, weights: [40, 50, 60] });
  });

  it('plans the next wave from the raised max', () => {
    // 65%, 75% and 85% of 105, each rounded once to 2.5.
    expect(plan('2026-11-02', raised)).toMatchObject({ waveWeek: 1, weights: [67.5, 80, 90] });
  });

  // #2582's usability test: at a max of 65, week 1's 75% set planned 50 and week 3's 45, since
  // each set was rounded from its week's rounded top set.
  it("rounds each set once from the max, so a percentage plans the same weight every week", () => {
    const at = (day: string) => prescribe(block(), wave({ trainingMax: 65 }), 3, 5, day);
    expect(at('2026-10-05')).toMatchObject({ weights: [40, 50, 55] });
    expect(at('2026-10-19')).toMatchObject({ weights: [50, 55, 60] });
    expect(at('2026-10-26')).toMatchObject({ weights: [25, 35, 40] });
  });

  // #2582: the workout says what the max rises by, and to what, from the max the wave plans from.
  it('says what max the wave plans from and what it rises by', () => {
    expect(plan('2026-10-14', {})).toMatchObject({ waveMax: 100, waveRaise: 5 });
    expect(plan('2026-10-23', raised)).toMatchObject({ waveMax: 100, waveRaise: 5 });
    expect(plan('2026-11-02', raised)).toMatchObject({ waveMax: 105, waveRaise: 5 });
  });

  it('leaves the wave fields off a style that is not a wave', () => {
    const rpt = prescribe(block(), { ...wave(), style: 'reverse_pyramid' }, 3, 2.5, '2026-10-14');
    expect(rpt).not.toHaveProperty('waveMax');
    expect(rpt).not.toHaveProperty('waveRaise');
  });

  it("doesn't raise the weights for the last session's reps", () => {
    expect(plan('2026-10-14', { lastReps: [5, 5, 12] })).toMatchObject({ weights: [70, 80, 90], progressed: false });
  });
});

describe('recordLastSessions for the 5/3/1 wave (#2570)', () => {
  const TODAY = '2026-11-20';
  const record = (pool: ReturnType<typeof wave>, records: LiftRecord[]) =>
    recordLastSessions(block({ pool: [pool] }), records, TODAY)?.[0];

  it('raises the max by the increment once a wave has a session in its 5/3/1 week', () => {
    const recorded = record(wave(), [...session('2026-10-07', [[65, 5], [75, 5], [85, 8]]), ...session('2026-10-21', [[75, 5], [85, 3], [95, 3]])]);
    expect(recorded).toMatchObject({ trainingMax: 105, lastReps: [5, 3, 3], lastDate: '2026-10-21' });
  });

  it("doesn't take the max from the session's weights", () => {
    const recorded = record(wave(), session('2026-10-14', [[150, 3], [160, 3], [170, 5]]));
    expect(recorded).toMatchObject({ trainingMax: 100, lastDate: '2026-10-14' });
  });

  it('holds the max through a wave whose 5/3/1 week has no session', () => {
    const records = [...session('2026-10-07', [[65, 5]]), ...session('2026-10-14', [[70, 3]]), ...session('2026-10-28', [[40, 5]])];
    expect(record(wave(), records)).toMatchObject({ trainingMax: 100, lastDate: '2026-10-28' });
  });

  it('counts a wave once, though its 5/3/1 week has two sessions', () => {
    const records = [...session('2026-10-20', [[95, 1]]), ...session('2026-10-22', [[95, 2]])];
    expect(record(wave(), records)).toMatchObject({ trainingMax: 105, lastDate: '2026-10-22' });
  });

  it("doesn't count again the wave already recorded at the entry's last session", () => {
    const recorded = record(wave({ lastDate: '2026-10-20', lastReps: [5, 3, 1] }), session('2026-10-22', [[95, 2]]));
    expect(recorded).toMatchObject({ trainingMax: 100, lastDate: '2026-10-22' });
  });

  it("counts a successor's copy from the start of its wave, when the copy has no session yet", () => {
    const successor = block({ period: 'monthly', start: '2026-11-01', pool: [wave()] });
    const records = [...session('2026-10-21', [[95, 1]]), ...session('2026-11-09', [[70, 3]])];
    const [lift] = recordLastSessions(successor, records, TODAY) ?? [];
    expect(lift).toMatchObject({ trainingMax: 105, lastDate: '2026-11-09' });
  });

  it('raises once for each wave since the last session it recorded', () => {
    const records = [...session('2026-10-21', [[95, 1]]), ...session('2026-11-18', [[100, 1]])];
    expect(record(wave(), records)).toMatchObject({ trainingMax: 110, lastDate: '2026-11-18' });
  });
});

// #2595: the raise was the user's default increment, 1.25 unless set, which the program's
// rounding to 5 hid: the next wave planned the same weights. It is now the lift's own.
describe("a wave lift's raise (#2595)", () => {
  const TODAY = '2026-11-20';
  const WEEK_3 = '2026-10-21';
  const NEXT_WAVE = '2026-11-02';
  const raisedFrom = (pool: ReturnType<typeof wave>) => {
    const logged = session(WEEK_3, [[75, 5], [85, 3], [95, 3]]).map((set) => ({ ...set, lift: pool.lift }));
    return recordLastSessions(block({ pool: [pool] }), logged, TODAY)?.[0];
  };

  it('defaults to 5 for an upper-body lift and 10 for a lower-body one, as Wendler raises them', () => {
    expect(defaultWaveRaise('Bench Press')).toBe(5);
    expect(defaultWaveRaise('Overhead Press')).toBe(5);
    expect(defaultWaveRaise('Lateral Raise')).toBe(5);
    expect(defaultWaveRaise('Squat')).toBe(10);
    expect(defaultWaveRaise('Deadlift')).toBe(10);
    expect(defaultWaveRaise('Hip Thrust')).toBe(10);
  });

  it('defaults to 5 for a lift the catalog has no muscles for', () => {
    expect(defaultWaveRaise('My Own Lift')).toBe(5);
  });

  it('uses the amount set on the lift over the default', () => {
    expect(waveRaiseOf(wave({ waveRaise: 7.5 }))).toBe(7.5);
    expect(waveRaiseOf(wave())).toBe(5);
  });

  it('raises the max by the default for the lift, and the next wave plans heavier at a 5 lb rounding', () => {
    const squat = entry('Squat', { style: 'wave_531', trainingMax: 100, sets: 3, waveStart: WAVE_START });
    const raised = raisedFrom(squat);
    expect(raised).toMatchObject({ trainingMax: 110 });
    const weekOne = (lift: typeof squat, day: string) => prescribe(block(), lift, 3, 5, day);
    expect(weekOne(squat, '2026-10-07')).toMatchObject({ waveWeek: 1, weights: [65, 75, 85] });
    // 65%, 75% and 85% of 110, each rounded to 5.
    expect(raised && weekOne(raised, NEXT_WAVE)).toMatchObject({ waveWeek: 1, weights: [70, 85, 95], waveRaise: 10 });
  });

  it('raises the max by the amount set on the lift', () => {
    const raised = raisedFrom(wave({ waveRaise: 7.5 }));
    expect(raised).toMatchObject({ trainingMax: 107.5 });
    expect(raised && prescribe(block(), raised, 3, 5, NEXT_WAVE)).toMatchObject({ weights: [70, 80, 90], waveRaise: 7.5 });
  });

  it('plans the rest of the raising wave from the max less the amount set on the lift', () => {
    const raised = wave({ waveRaise: 7.5, trainingMax: 107.5, lastDate: WEEK_3, lastReps: [5, 3, 3] });
    expect(prescribe(block(), raised, 3, 5, '2026-10-28')).toMatchObject({ waveWeek: 4, waveMax: 100, weights: [40, 50, 60] });
  });

  it('records what it added, and takes that back for the rest of the wave if the raise changes', () => {
    const raised = raisedFrom(wave({ waveRaise: 7.5 }));
    expect(raised).toMatchObject({ trainingMax: 107.5, lastRaise: 7.5 });
    // The lifter changes the raise during the deload week: this wave still plans from 100.
    const changed = raised && { ...raised, waveRaise: 10 };
    expect(changed && prescribe(block(), changed, 3, 5, '2026-10-28')).toMatchObject({ waveMax: 100, waveRaise: 7.5, weights: [40, 50, 60] });
    // The next wave rises by the new amount once its week 3 is logged.
    expect(changed && prescribe(block(), changed, 3, 5, NEXT_WAVE)).toMatchObject({ waveMax: 107.5, waveRaise: 10 });
  });

  it('records no raise for a session that earned none', () => {
    const logged = session('2026-10-07', [[65, 5], [75, 5], [85, 5]]).map((set) => ({ ...set, lift: 'Lateral Raise' }));
    const [recorded] = recordLastSessions(block({ pool: [wave()] }), logged, TODAY) ?? [];
    expect(recorded).toMatchObject({ trainingMax: 100 });
    expect(recorded).not.toHaveProperty('lastRaise');
  });

  it('takes back the lift’s raise for a max raised before the amount was recorded', () => {
    const legacy = wave({ trainingMax: 101.25, lastDate: WEEK_3, lastReps: [5, 3, 3] });
    expect(prescribe(block(), legacy, 3, 5, '2026-10-28')).toMatchObject({ waveMax: 96.25, waveRaise: 5 });
  });
});

describe('withWaveStarts (#2570)', () => {
  const TODAY = '2026-11-02';

  it('starts a lift put on the wave today, whatever start was sent', () => {
    expect(withWaveStarts([], [wave({ waveStart: '2020-01-06' })], TODAY)[0]?.waveStart).toBe(TODAY);
    expect(withWaveStarts([entry('Lateral Raise')], [wave({ waveStart: undefined })], TODAY)[0]?.waveStart).toBe(TODAY);
  });

  it('keeps the start of a lift already on the wave', () => {
    expect(withWaveStarts([wave()], [wave({ waveStart: TODAY })], TODAY)[0]?.waveStart).toBe(WAVE_START);
  });

  it('drops the start from a lift off the wave', () => {
    const [next] = withWaveStarts([wave()], [entry('Lateral Raise', { style: 'ten_by_ten', waveStart: WAVE_START })], TODAY);
    expect(next).not.toHaveProperty('waveStart');
  });
});
