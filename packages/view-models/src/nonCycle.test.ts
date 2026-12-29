import { complexTag, nextNonCycleSetNum, nonCycleDateError, nonCycleSetLine, plainNonCycleSet } from './nonCycle';

const byName = (names: Record<string, string>) => (lift: string) => names[lift] ?? lift;

describe('nextNonCycleSetNum', () => {
  it('starts each lift at set 1', () => {
    expect(nextNonCycleSetNum([], 'Squat', byName({}))).toBe(1);
    expect(nextNonCycleSetNum([{ lift: 'Bench Press', setNum: 3 }], 'Squat', byName({}))).toBe(1);
  });

  it('counts the sets stored under the lift id, by name (#1737)', () => {
    const records = [
      { lift: 'Squat', setNum: 1 },
      { lift: 'custom-1', setNum: 2 },
    ];
    expect(nextNonCycleSetNum(records, 'Squat', byName({ 'custom-1': 'Squat' }))).toBe(3);
  });

  it('leaves out a complex’s sets, which are numbered on their own slot', () => {
    const records = [
      { lift: 'Squat', setNum: 1 },
      { lift: 'Squat', setNum: 4, complex: 'Bear Complex' },
    ];
    expect(nextNonCycleSetNum(records, 'Squat', byName({}))).toBe(2);
  });
});

describe('nonCycleSetLine', () => {
  it('says the set with its weight in the lifter’s unit', () => {
    expect(nonCycleSetLine({ lift: 'Squat', setNum: 2, weight: 225, reps: 5 }, 'Squat', 'lbs')).toBe('Squat set 2: 225 lbs × 5');
    expect(nonCycleSetLine({ lift: 'Squat', setNum: 1, weight: 220.462, reps: 3 }, 'Squat', 'kg')).toMatch(/^Squat set 1: 100 kg × 3$/);
  });

  it('names a complex’s set by its complex and round', () => {
    const record = { lift: 'Squat', setNum: 1, weight: 95, reps: 6, complex: 'Bear Complex', complexRound: 2 };
    expect(nonCycleSetLine(record, 'Squat', 'lbs')).toBe('Squat set 1: 95 lbs × 6 (Bear Complex, round 2)');
    expect(complexTag({ complex: 'Bear Complex' })).toBe('');
  });
});

describe('plainNonCycleSet', () => {
  it('is a set outside any complex or group, with no later stages', () => {
    expect(plainNonCycleSet({})).toBe(true);
    expect(plainNonCycleSet({ complex: 'Bear Complex' })).toBe(false);
    expect(plainNonCycleSet({ setGroup: 'A' })).toBe(false);
    expect(plainNonCycleSet({ setStyle: 'drop', stages: [{ weight: 100, reps: 5 }] })).toBe(false);
  });
});

describe('nonCycleDateError', () => {
  const today = '2026-12-29';

  it('takes a real day up to today', () => {
    expect(nonCycleDateError('2026-12-29', today)).toBeNull();
    expect(nonCycleDateError(' 2026-01-31 ', today)).toBeNull();
  });

  it('refuses a day that isn’t one, or comes after today', () => {
    expect(nonCycleDateError('2026-02-30', today)).toMatch(/year-month-day/);
    expect(nonCycleDateError('12/29/2026', today)).toMatch(/year-month-day/);
    expect(nonCycleDateError('2026-12-30', today)).toMatch(/later than today/);
  });
});
