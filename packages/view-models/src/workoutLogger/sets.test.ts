import {
  answeredSet,
  formatLoggedWeight,
  formatWarmUpWeight,
  formatWorkingWeight,
  initialSetEntry,
  modificationIds,
  occurrenceKey,
  parseSetEntry,
  setKey,
} from './sets';
import type { LoggedSet } from './types';

const record = (over: Partial<LoggedSet> = {}): LoggedSet => ({ id: 'r1', weight: 200, reps: 5, ...over }) as LoggedSet;

describe('occurrenceKey and setKey (#1027)', () => {
  it('gives two occurrences of one lift different keys', () => {
    expect(occurrenceKey({ lift: 'Squat' })).not.toBe(occurrenceKey({ lift: 'Squat', occurrence: 1 }));
    expect(setKey({ lift: 'Squat', occurrence: 1 }, 2)).toBe(`${occurrenceKey({ lift: 'Squat', occurrence: 1 })}-2`);
  });
});

describe('weight formatting', () => {
  it('shows a barbell warm-up at its total, and a bodyweight one as BW or the load added', () => {
    expect(formatWarmUpWeight(135, null, false, 'lbs')).toBe('135 lbs');
    expect(formatWarmUpWeight(150, 180, true, 'lbs')).toBe('BW');
    expect(formatWarmUpWeight(200, 180, true, 'lbs')).toBe('+20 lbs');
  });

  it('offers a bodyweight working set at the added load, in lbs', () => {
    expect(formatWorkingWeight(225, null, false, 'lbs')).toEqual({ display: '225 lbs', value: 225 });
    expect(formatWorkingWeight(200, 180, true, 'lbs')).toEqual({ display: '+20 lbs', value: 20 });
  });

  it('reads a bodyweight working set with nothing added as body weight, with or without a weigh-in (#2935)', () => {
    expect(formatWorkingWeight(180, 180, true, 'lbs')).toEqual({ display: 'Body weight', value: 0 });
    expect(formatWorkingWeight(170, 180, true, 'lbs')).toEqual({ display: 'Body weight', value: 0 });
    // No training max plans a total of 0: nothing is added, whatever the body weight.
    expect(formatWorkingWeight(0, null, true, 'lbs')).toEqual({ display: 'Body weight', value: 0 });
    // A barbell lift at 0 is still a number.
    expect(formatWorkingWeight(0, null, false, 'lbs')).toEqual({ display: '0 lbs', value: 0 });
  });

  it('reads a logged bodyweight set with nothing added as body weight, as the details page does (#2935)', () => {
    expect(formatLoggedWeight(record({ weight: 0, loggedBodyWeight: 225 }), null, true, 'lbs')).toBe('Body weight');
    expect(formatLoggedWeight(record({ weight: 220 }), 225, true, 'lbs')).toBe('Body weight');
    // A barbell set logged at 0 is still a number.
    expect(formatLoggedWeight(record({ weight: 0 }), null, false, 'lbs')).toBe('0 lbs');
  });

  it('shows a logged bodyweight set as added weight, and the total when the day has no weigh-in (#1628)', () => {
    expect(formatLoggedWeight(record({ weight: 20, loggedBodyWeight: 180 }), null, true, 'lbs')).toBe('+20 lbs');
    expect(formatLoggedWeight(record({ weight: 200 }), 180, true, 'lbs')).toBe('+20 lbs');
    expect(formatLoggedWeight(record({ weight: 200 }), null, true, 'lbs')).toBe('200 lbs total, body weight not logged');
    expect(formatLoggedWeight(record({ weight: 200 }), 180, false, 'lbs')).toBe('200 lbs');
  });
});

describe('answeredSet and modificationIds', () => {
  it('reads a set by id, weight and reps (#1608)', () => {
    expect(answeredSet(record())).toBe('r1|200|5');
  });

  it('lists a set\'s modification ids, and none for no set', () => {
    expect(modificationIds(record({ modifications: [{ id: 'm1', name: 'Paused' }] }))).toEqual(['m1']);
    expect(modificationIds(undefined)).toEqual([]);
  });
});

describe('parseSetEntry', () => {
  it('reads numbers a set can log', () => {
    expect(parseSetEntry('0', '5')).toEqual({ weight: 0, reps: 5 });
    expect(parseSetEntry('102.5', '3')).toEqual({ weight: 102.5, reps: 3 });
  });

  it.each([
    ['abc', '5'],
    ['-5', '5'],
    ['100', '0'],
    ['100', 'x'],
  ])('rejects weight %s with reps %s', (weight, reps) => {
    expect(parseSetEntry(weight, reps)).toBeNull();
  });
});

describe('initialSetEntry (#1153, #1211)', () => {
  const set = { reps: 5 };

  it('opens a set with nothing to offer empty (#1745)', () => {
    expect(initialSetEntry(null, undefined, { reps: 0, blank: true }, 0)).toMatchObject({ weight: '', reps: '' });
  });

  it('opens at the plan with nothing saved', () => {
    expect(initialSetEntry(null, undefined, set, 225)).toEqual({
      weight: '225',
      reps: '5',
      notes: '',
      weightTyped: false,
      repsTyped: false,
    });
  });

  it('opens a work/rest round at last time’s reps when it has them (#2150)', () => {
    expect(initialSetEntry(null, undefined, { reps: 10, prefillReps: 12 }, 65)).toMatchObject({ weight: '65', reps: '12' });
    expect(initialSetEntry(null, record({ weight: 65, reps: 9 }), { reps: 10, prefillReps: 12 }, 65)).toMatchObject({
      reps: '9',
    });
  });

  it('opens a logged set at what it logged', () => {
    expect(initialSetEntry(null, record({ weight: 230, reps: 4, notes: 'easy' }), set, 225)).toMatchObject({
      weight: '230',
      reps: '4',
      notes: 'easy',
    });
  });

  it('keeps a typed draft, and follows the plan for an untyped one', () => {
    const typed = { weight: '240', reps: '3', notes: 'n', weightTyped: true, repsTyped: true };
    expect(initialSetEntry(typed, undefined, set, 225)).toMatchObject({ weight: '240', reps: '3', notes: 'n' });
    const untyped = { weight: '200', reps: '8', notes: '', weightTyped: false, repsTyped: false };
    expect(initialSetEntry(untyped, undefined, set, 225)).toMatchObject({ weight: '225', reps: '5' });
  });

  it('counts a draft from before the flags as typed when it differs from the plan', () => {
    expect(initialSetEntry({ weight: '240', reps: '5', notes: '' }, undefined, set, 225)).toMatchObject({
      weight: '240',
      weightTyped: true,
      repsTyped: false,
    });
  });
});
