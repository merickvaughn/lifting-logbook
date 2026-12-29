import { PICKER_LIFT_NAMES } from '@lifting-logbook/core';
import { isKnownLift, liftListing, matchedSpelling, nearMissLift, plannedLiftName, toCustomLiftName } from './liftNames';

describe('toCustomLiftName', () => {
  it('marks a deleted lift archived, and only a deleted one', () => {
    expect(toCustomLiftName({ id: 'c1', name: 'Yoke Walk', archivedAt: '2026-12-01' })).toEqual({
      id: 'c1',
      name: 'Yoke Walk',
      archived: true,
    });
    expect(toCustomLiftName({ id: 'c2', name: 'Sled Push', archivedAt: null })).toEqual({ id: 'c2', name: 'Sled Push' });
  });
});

describe('liftListing and plannedLiftName', () => {
  it('names a custom lift stored by its id by its name', () => {
    const name = liftListing(['c1', 'Squat'], [{ id: 'c1', name: 'Yoke Walk' }]);
    expect(name('c1')).toBe('Yoke Walk');
    expect(name('Squat')).toBe('Squat');
  });

  it('names a lift as stored when no custom lift has its id', () => {
    expect(plannedLiftName([{ lift: 'Bench Press' }])('Bench Press')).toBe('Bench Press');
  });
});


// A name that is no lift is saved as typed; a slip for a lift offers that lift (#2199).
describe('isKnownLift', () => {
  it.each(['Bench Press', 'bench press', '  Squat ', 'RDL', 'bench-press', 'Trap Bar Deadlift'])('%s names a lift', (name) => {
    expect(isKnownLift(name, [...PICKER_LIFT_NAMES, 'Trap Bar Deadlift'])).toBe(true);
  });

  it.each(['Sled Drag', 'Bench Pres', 'rdl'])('%s names no lift', (name) => {
    expect(isKnownLift(name, PICKER_LIFT_NAMES)).toBe(false);
  });
});

describe('nearMissLift', () => {
  it.each([
    // A letter dropped, added, changed, or two swapped.
    ['Bench Pres', 'Bench Press'],
    ['Bench Presss', 'Bench Press'],
    ['Bench Prass', 'Bench Press'],
    ['Bnech Press', 'Bench Press'],
    // Another spelling, in another case.
    ['rdl', 'Romanian Deadlift'],
    ['ohp', 'Overhead Press'],
    // One edit from another spelling, or from a catalog id read with spaces.
    ['Barbel Thruster', 'Thruster'],
    ['kb swng', 'Kettlebell Swing'],
    // A custom lift counts too.
    ['Trap Bar Deadlfit', 'Trap Bar Deadlift'],
  ])('"%s" offers %s', (typed, offered) => {
    expect(nearMissLift(typed, [...PICKER_LIFT_NAMES, 'Trap Bar Deadlift'])).toBe(offered);
  });

  it.each(['Sled Drag', 'Bench Prs', 'Bnech Pres', 'DL', 'OH', ''])('"%s" offers nothing', (typed) => {
    expect(nearMissLift(typed, PICKER_LIFT_NAMES)).toBeUndefined();
  });
});

// A picker shows the spelling that matched when the lift's name doesn't contain the query (#2164).
describe('matchedSpelling', () => {
  it.each([
    ['Romanian Deadlift', 'rdl', 'RDL'],
    ['Overhead Press', 'OHP', 'OHP'],
    ['Thruster', 'barbell', 'Barbell Thruster'],
    // A written spelling wins over the catalog id, which also contains "db".
    ['Incline Dumbbell Press', 'db', 'Incline DB Press'],
    // Only the id matches, so it's shown with spaces for hyphens.
    ['Kettlebell Swing', 'kb', 'kb swing'],
  ])('%s matched by "%s" shows %s', (name, query, shown) => {
    expect(matchedSpelling(name, query)).toBe(shown);
  });

  it('is undefined when the name itself matches, the query is empty, or nothing matches', () => {
    expect(matchedSpelling('Romanian Deadlift', 'dead')).toBeUndefined();
    expect(matchedSpelling('Romanian Deadlift', '  ')).toBeUndefined();
    expect(matchedSpelling('Romanian Deadlift', 'zzz')).toBeUndefined();
    expect(matchedSpelling('Zercher Squat', 'zer')).toBeUndefined();
  });
});
