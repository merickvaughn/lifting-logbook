import { DEFAULT_FOCUS_TIMER, emptyFocusDayState } from '@lifting-logbook/types/values';
import { parseFocusDayState, parseFocusPool, parseFocusTimer } from './focus-json';

const poolEntry = () => ({
  lift: 'Hammer Curl',
  include: 'auto',
  ruleLift: '',
  swapTo: '',
  sets: 3,
  repsLow: 10,
  repsHigh: 12,
  weight: 25,
  trainingMax: 40,
  percent: 65,
  rpe: 8,
});

describe('focus JSON read guards', () => {
  it('keeps the rest of a day state when only its placement is unreadable', () => {
    const state = parseFocusDayState({
      modes: { b1: 'pick', b2: 'sometimes' },
      picks: { b1: ['Hammer Curl'] },
      trims: { b1: ['Cable Curl'], b2: [1] },
      placement: 'retired-value',
      order: ['a', 'b'],
      dismissed: true,
    });
    expect(state).toEqual({
      modes: { b1: 'pick' },
      picks: { b1: ['Hammer Curl'] },
      trims: { b1: ['Cable Curl'] },
      placement: 'after',
      order: ['a', 'b'],
      dismissed: true,
    });
  });

  it('keeps a rule substitute that is a string, and reads any other value as absent without dropping the entry (#2539)', () => {
    const rule = { ...poolEntry(), include: 'rule', ruleLift: 'Bench Press' };
    expect(parseFocusPool([{ ...rule, ruleInstead: 'Incline DB Curl' }])).toEqual([{ ...rule, ruleInstead: 'Incline DB Curl' }]);
    expect(parseFocusPool([{ ...rule, ruleInstead: 7 }])).toEqual([rule]);
    expect(parseFocusPool([rule])).toEqual([rule]);
  });

  it('keeps a known style, and reads an unknown one as none without dropping the entry (#2540)', () => {
    const lift = poolEntry();
    // With the style's own sets and rep range, whatever was stored.
    expect(parseFocusPool([{ ...lift, style: 'reverse_pyramid' }])).toEqual([
      { ...lift, style: 'reverse_pyramid', sets: 3, repsLow: 6, repsHigh: 6 },
    ]);
    expect(parseFocusPool([{ ...lift, style: 'five_by_five' }])).toEqual([lift]);
    expect(parseFocusPool([lift])).toEqual([lift]);
  });

  it("keeps a 5/3/1 wave lift's start, and drops one that isn't a date (#2570)", () => {
    const lift = poolEntry();
    const wave = { ...lift, style: 'wave_531', sets: 3, repsLow: 5, repsHigh: 5 };
    expect(parseFocusPool([{ ...wave, waveStart: '2026-10-05' }])).toEqual([{ ...wave, waveStart: '2026-10-05' }]);
    expect(parseFocusPool([{ ...wave, waveStart: 'soon' }])).toEqual([wave]);
  });

  it("keeps a wave lift's raise, and drops one the DTO would refuse (#2595)", () => {
    const wave = { ...poolEntry(), style: 'wave_531', sets: 3, repsLow: 5, repsHigh: 5 };
    expect(parseFocusPool([{ ...wave, waveRaise: 7.5 }])).toEqual([{ ...wave, waveRaise: 7.5 }]);
    for (const waveRaise of [0, 1.25, -5, 51, '10']) expect(parseFocusPool([{ ...wave, waveRaise }])).toEqual([wave]);
  });

  it('keeps what a wave raised the max by, and drops a value outside the raise limit (#2595)', () => {
    const wave = { ...poolEntry(), style: 'wave_531', sets: 3, repsLow: 5, repsHigh: 5 };
    for (const lastRaise of [0, 1.25, 10]) expect(parseFocusPool([{ ...wave, lastRaise }])).toEqual([{ ...wave, lastRaise }]);
    for (const lastRaise of [-1, 51, '5']) expect(parseFocusPool([{ ...wave, lastRaise }])).toEqual([wave]);
  });

  it('reads a non-object as the empty state, a fresh one each time', () => {
    const first = parseFocusDayState('garbage');
    expect(first).toEqual(emptyFocusDayState());
    first.trims.x = ['mutated'];
    expect(parseFocusDayState(null).trims).toEqual({});
  });

  it('drops pool entries that no longer read as entries, keeping the rest', () => {
    const good = {
      lift: 'Hammer Curl',
      include: 'auto',
      ruleLift: '',
      swapTo: '',
      sets: 3,
      repsLow: 10,
      repsHigh: 12,
      weight: 25,
      trainingMax: 40,
      percent: 65,
      rpe: 8,
    };
    expect(parseFocusPool([good, { ...good, include: 'never' }, 'x'])).toEqual([good]);
    expect(parseFocusPool({ not: 'an array' })).toEqual([]);
  });

  it("keeps a recorded session's lastReps and lastDate, dropping an unreadable lastDate (#1221)", () => {
    const recorded = { ...poolEntry(), lastReps: [12, 12, 12], lastDate: '2026-10-20' };
    expect(parseFocusPool([recorded])).toEqual([recorded]);
    expect(parseFocusPool([{ ...recorded, lastDate: 'yesterday' }])).toEqual([{ ...poolEntry(), lastReps: [12, 12, 12] }]);
  });

  it('falls back to the default timer when the stored one is unreadable', () => {
    expect(parseFocusTimer({ prep: 5, set: 30, rest: 40 })).toEqual({ prep: 5, set: 30, rest: 40 });
    expect(parseFocusTimer({ prep: -1, set: 30, rest: 40 })).toEqual(DEFAULT_FOCUS_TIMER);
  });
});
