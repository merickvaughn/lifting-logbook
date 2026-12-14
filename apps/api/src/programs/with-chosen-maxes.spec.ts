import { liftIdFor } from '@lifting-logbook/core';
import { withChosenMaxes } from './macrocycle-generation.service';

/** The lifter's chosen maxes laid over the recalculated ones (#2316). */
describe('withChosenMaxes', () => {
  const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
  const start = day('2026-12-14');
  // Two spellings of one lift, as the `lift` column can hold (liftIdentity.ts): a catalog name
  // and its alias.
  const SPELLINGS = ['Bench Press', 'Flat Bench Press'];
  const maxes = () => [
    { lift: SPELLINGS[0] ?? '', weight: 200, dateUpdated: day('2026-09-01') },
    { lift: SPELLINGS[1] ?? '', weight: 205, dateUpdated: day('2026-10-01') },
    { lift: 'Squat', weight: 300, dateUpdated: day('2026-09-01') },
  ];

  it('two spellings name one lift', () => {
    expect(liftIdFor(SPELLINGS[0] ?? '')).toBe(liftIdFor(SPELLINGS[1] ?? ''));
  });

  it('returns every row untouched when nothing was chosen', () => {
    const before = maxes();
    expect(withChosenMaxes(before, [], start)).toBe(before);
  });

  it('keeps every spelling, puts the choice on each, and dates it the start', () => {
    expect(withChosenMaxes(maxes(), [{ lift: 'Bench Press', weight: 210 }], start)).toEqual([
      { lift: 'Bench Press', weight: 210, dateUpdated: start },
      { lift: 'Flat Bench Press', weight: 210, dateUpdated: start },
      { lift: 'Squat', weight: 300, dateUpdated: day('2026-09-01') },
    ]);
  });

  it('leaves a max chosen at its own weight as it was, to the cent', () => {
    const before = maxes();
    expect(withChosenMaxes(before, [{ lift: 'Squat', weight: 300.001 }], start)[2]).toBe(before[2]);
  });

  it('adds a chosen lift with no max, and takes the last of two choices', () => {
    const result = withChosenMaxes(
      maxes(),
      [
        { lift: 'Deadlift', weight: 999 },
        { lift: 'Deadlift', weight: 400 },
      ],
      start,
    );
    expect(result).toHaveLength(4);
    expect(result[3]).toEqual({ lift: 'Deadlift', weight: 400, dateUpdated: start });
  });
});
