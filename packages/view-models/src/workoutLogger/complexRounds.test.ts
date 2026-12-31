import { complexRoundsOf, plannedRoundsText, roundsDoneText } from './complexRounds';

const set = (id: string, complexRound: number, setNum: number) => ({ id, setNum, weight: 100, reps: 3, lift: 'Squat', complexRound });

describe('complexRoundsOf', () => {
  it('groups logged sets by round, rounds and sets in order', () => {
    const rounds = complexRoundsOf([set('c', 2, 4), set('a', 1, 2), set('b', 1, 1), set('d', 2, 3)]);
    expect(rounds.map(([round, sets]) => [round, sets.map((s) => s.id)])).toEqual([
      [1, ['b', 'a']],
      [2, ['d', 'c']],
    ]);
  });

  it('is empty with nothing logged', () => {
    expect(complexRoundsOf([])).toEqual([]);
  });
});

describe('plannedRoundsText', () => {
  it('says one weight once when every round has it', () => {
    expect(plannedRoundsText(['95 lbs', '95 lbs'])).toBe('Planned: 2 rounds at 95 lbs');
    expect(plannedRoundsText(['95 lbs'])).toBe('Planned: 1 round at 95 lbs');
  });

  it('names each round when the weights differ', () => {
    expect(plannedRoundsText(['95 lbs', '105 lbs'])).toBe('Planned: round 1 at 95 lbs, round 2 at 105 lbs');
  });
});

describe('roundsDoneText', () => {
  it('counts against the plan, and past it without one', () => {
    expect(roundsDoneText(1, 2)).toBe('1 of 2 rounds done');
    expect(roundsDoneText(3, 2)).toBe('3 rounds done');
  });
});
