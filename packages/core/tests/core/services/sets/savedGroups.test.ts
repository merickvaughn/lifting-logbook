import { GROUP_KIND_LABELS, groupKindOf, savedGroupLiftsProblem, savedGroupSizeProblem } from '@src/core';

// Two lifts are a superset and three or more a circuit, as a program group's rows are (#1739, #1742).
describe('groupKindOf (#1742)', () => {
  it.each([
    [2, 'superset', 'Superset'],
    [3, 'circuit', 'Circuit'],
    [10, 'circuit', 'Circuit'],
  ] as const)('calls a group of %i lifts a %s', (lifts, kind, label) => {
    expect(groupKindOf(lifts)).toBe(kind);
    expect(GROUP_KIND_LABELS[groupKindOf(lifts)]).toBe(label);
  });
});

// The one check of a saved group's lifts, which the API, the import and the editor all make (#1742).
describe('savedGroupLiftsProblem (#1742)', () => {
  const SIZE = 'A group has 2 to 10 lifts: two make a superset, three or more a circuit.';
  const lifts = (n: number) => Array.from({ length: n }, (_, i) => `Lift ${i + 1}`);

  it.each([2, 3, 10])('accepts %i different lifts', (n) => expect(savedGroupLiftsProblem(lifts(n))).toBeUndefined());

  it.each([0, 1, 11])('refuses %i lifts', (n) => expect(savedGroupLiftsProblem(lifts(n))).toBe(SIZE));

  it('checks the size alone for the import, which leaves a repeat to the plan', () => {
    expect([1, 2, 10, 11].map(savedGroupSizeProblem)).toEqual([SIZE, undefined, undefined, SIZE]);
  });

  it('refuses a lift twice, however a catalog lift is spelled', () => {
    expect(savedGroupLiftsProblem(['Squat', 'Deadlift', 'Squat'])).toBe('Squat is in the group twice. A group has each lift once.');
    expect(savedGroupLiftsProblem(['Squat', 'Back Squat'])).toBe('Back Squat is in the group twice. A group has each lift once.');
    expect(savedGroupLiftsProblem(['Bench Press', 'Bench Press '])).toBe('Bench Press is in the group twice. A group has each lift once.');
  });

  it('names a lift twice as nameOf gives it, such as a custom lift by its name', () => {
    expect(savedGroupLiftsProblem(['custom-1', 'Squat', 'custom-1'], (lift) => (lift === 'custom-1' ? 'Hang Clean' : lift))).toBe(
      'Hang Clean is in the group twice. A group has each lift once.',
    );
  });
});
