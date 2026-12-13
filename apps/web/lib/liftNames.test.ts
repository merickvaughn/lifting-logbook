import { matchedSpelling } from './liftNames';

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
