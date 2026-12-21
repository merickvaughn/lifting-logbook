import { LIFT_CATALOG } from '@lifting-logbook/core';
import { catalogOffTarget, focusLiftOptions, offTargetText } from './focusLifts';

describe('focusLiftOptions (#2702)', () => {
  it('offers every catalog lift, the area’s first and tagged, then the lifter’s own lifts', () => {
    const options = focusLiftOptions('Biceps', { exclude: [], customLifts: ['Zottman Row', 'Band Curl'] });
    const lifts = options.map(([lift]) => lift);
    expect(lifts).toEqual(expect.arrayContaining(LIFT_CATALOG.map((lift) => lift.name)));
    expect(lifts).toHaveLength(LIFT_CATALOG.length + 2);
    // The area's lifts come first, each tagged; Bench Press trains none of it.
    const curl = lifts.indexOf('Cable Curl');
    const bench = lifts.indexOf('Bench Press');
    expect(curl).toBeLessThan(bench);
    expect(options[curl]).toEqual(['Cable Curl', 'Cable Curl · Biceps']);
    expect(options[bench]).toEqual(['Bench Press', 'Bench Press']);
    // The lifter's own lifts close the list, alphabetically.
    expect(options.slice(-2)).toEqual([
      ['Band Curl', 'Band Curl · your lift'],
      ['Zottman Row', 'Zottman Row · your lift'],
    ]);
  });

  it('leaves out the excluded lifts, and a custom lift named like a catalog lift', () => {
    const lifts = focusLiftOptions('Biceps', { exclude: ['Cable Curl', 'Band Curl'], customLifts: ['Band Curl', 'Squat'] }).map(
      ([lift]) => lift,
    );
    expect(lifts).not.toContain('Cable Curl');
    expect(lifts).not.toContain('Band Curl');
    expect(lifts.filter((lift) => lift === 'Squat')).toHaveLength(1);
  });

  it('puts a strength quality’s tagged lifts first', () => {
    const [first] = focusLiftOptions('Maximal strength', { exclude: [] });
    const lift = LIFT_CATALOG.find((entry) => entry.name === first?.[0]);
    expect(lift?.qualities).toContain('Maximal strength');
    expect(first?.[1]).toBe(`${lift?.name} · Maximal strength`);
  });

  it('says what a lift needs once the equipment list is saved, hiding none', () => {
    const options = focusLiftOptions('Biceps', { exclude: [], owned: [] });
    expect(options).toHaveLength(LIFT_CATALOG.length);
    expect(options.find(([lift]) => lift === 'Cable Curl')?.[1]).toMatch(/^Cable Curl · Biceps · needs /);
  });
});

describe('offTargetText and catalogOffTarget (#2702)', () => {
  it('names the area, or the quality', () => {
    expect(offTargetText('Bench Press', 'Biceps')).toBe('Bench Press doesn’t train Biceps');
    expect(offTargetText('Cable Curl', 'Power')).toBe('Cable Curl isn’t one of the Power lifts');
  });

  it('is true only for a catalog lift that doesn’t suit the block', () => {
    expect(catalogOffTarget('Bench Press', 'Biceps')).toBe(true);
    expect(catalogOffTarget('Cable Curl', 'Biceps')).toBe(false);
    expect(catalogOffTarget('Cable Curl', 'Maximal strength')).toBe(true);
    expect(catalogOffTarget('My Own Lift', 'Biceps')).toBe(false);
  });
});
