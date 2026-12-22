import { LIFT_CATALOG, buildMuscleTargetResolver, defaultPoolEntry } from '@lifting-logbook/core';
import type { FocusPoolEntry } from '@lifting-logbook/types';
import { dropUnusedStandIns, focusLiftGroups, focusLiftOptions, liftOffTarget, offTargetText, outsidePoolText } from './focusLifts';

const own = (...names: string[]) => names.map((name) => ({ name }));

describe('focusLiftOptions (#2702)', () => {
  it('offers every catalog lift, the area’s first and tagged, then the lifter’s own lifts', () => {
    const options = focusLiftOptions('Biceps', { exclude: [], customLifts: own('Zottman Row', 'Band Curl') });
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

  it('leaves out the excluded lifts, a custom lift named like a catalog lift, and an archived one', () => {
    const lifts = focusLiftOptions('Biceps', {
      exclude: ['Cable Curl', 'Band Curl'],
      customLifts: [...own('Band Curl', 'Squat'), { name: 'Old Curl', archived: true }, { name: 'Gone Row', archivedAt: '2026-01-01' }],
    }).map(([lift]) => lift);
    expect(lifts).not.toContain('Cable Curl');
    expect(lifts).not.toContain('Band Curl');
    expect(lifts).not.toContain('Old Curl');
    expect(lifts).not.toContain('Gone Row');
    expect(lifts.filter((lift) => lift === 'Squat')).toHaveLength(1);
  });

  it('groups the same lifts, in the same order, under headings (#2724)', () => {
    const input = { exclude: ['Cable Curl'], customLifts: own('Zottman Row', 'Band Curl') };
    const groups = focusLiftGroups('Biceps', input);
    expect(groups.map((group) => group.heading)).toEqual(['Trains Biceps', 'Other lifts', 'Your lifts']);
    // The flat list, untagged, is the groups' lifts in order.
    expect(groups.flatMap((group) => group.options.map(([lift]) => lift))).toEqual(
      focusLiftOptions('Biceps', input).map(([lift]) => lift),
    );
    expect(groups[0]?.options).toContainEqual(['Hammer Curl', 'Hammer Curl']);
    expect(groups[2]?.options).toEqual([
      ['Band Curl', 'Band Curl'],
      ['Zottman Row', 'Zottman Row'],
    ]);
  });

  it('names a quality’s group by the quality, keeps what a lift needs, and leaves out an empty group', () => {
    const groups = focusLiftGroups('Power', { exclude: [], owned: [] });
    expect(groups.map((group) => group.heading)).toEqual(['Power lifts', 'Other lifts']);
    expect(groups[0]?.options.some(([, label]) => label.includes(' · needs '))).toBe(true);
  });

  it('leaves out a catalog lift whose id or alias is excluded (#2719)', () => {
    const byId = focusLiftOptions('Shoulders', { exclude: ['lateral-raise'] }).map(([lift]) => lift);
    expect(byId).not.toContain('Lateral Raise');
    const byAlias = focusLiftOptions('Shoulders', { exclude: ['Lateral Raises'] }).map(([lift]) => lift);
    expect(byAlias).not.toContain('Lateral Raise');
    expect(byAlias).toContain('Face Pull');
  });

  it('sorts and tags by the lifter’s muscles where they changed a lift', () => {
    const resolveMuscles = buildMuscleTargetResolver([{ lift: 'Bench Press', muscleGroups: ['Biceps'] }]);
    const options = focusLiftOptions('Biceps', { exclude: [], resolveMuscles });
    const bench = options.findIndex(([lift]) => lift === 'Bench Press');
    expect(options[bench]).toEqual(['Bench Press', 'Bench Press · Biceps']);
    const firstUntagged = options.findIndex(([, label]) => !label.endsWith(' · Biceps'));
    expect(firstUntagged).toBeGreaterThan(0);
    expect(bench).toBeLessThan(firstUntagged);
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

describe('offTargetText, outsidePoolText and liftOffTarget (#2702)', () => {
  it('names the area, or the quality', () => {
    expect(offTargetText('Bench Press', 'Biceps')).toBe('Bench Press doesn’t train Biceps');
    expect(offTargetText('Cable Curl', 'Power')).toBe('Cable Curl isn’t one of the Power lifts');
    expect(outsidePoolText('Bench Press')).toBe('Bench Press isn’t in this block’s lift pool, so the block won’t progress it or count it in its summary');
  });

  it('is true only for a lift that doesn’t suit the block', () => {
    expect(liftOffTarget('Bench Press', 'Biceps')).toBe(true);
    expect(liftOffTarget('Cable Curl', 'Biceps')).toBe(false);
    expect(liftOffTarget('Cable Curl', 'Maximal strength')).toBe(true);
    expect(liftOffTarget('My Own Lift', 'Biceps')).toBe(false);
  });

  it('follows the lifter’s muscles, as the workout’s flag does', () => {
    const resolveMuscles = buildMuscleTargetResolver([
      { lift: 'Bench Press', muscleGroups: ['Biceps'] },
      { lift: 'My Own Lift', muscleGroups: ['Chest'] },
    ]);
    expect(liftOffTarget('Bench Press', 'Biceps', resolveMuscles)).toBe(false);
    expect(liftOffTarget('My Own Lift', 'Biceps', resolveMuscles)).toBe(true);
  });
});

describe('dropUnusedStandIns (#2702)', () => {
  const standIn = (lift: string): FocusPoolEntry => ({ ...defaultPoolEntry(lift), include: 'swap' });
  const rule = (instead: string): FocusPoolEntry => ({ ...defaultPoolEntry('Lateral Raise'), include: 'rule', ruleLift: 'Squat', ruleInstead: instead });

  it('drops a stand-in nothing uses any more, as it was added', () => {
    const pool = [rule('Arnold Press'), standIn('Cable Curl'), standIn('Arnold Press')];
    expect(dropUnusedStandIns(pool, ['Cable Curl'], 'Shoulders').map((entry) => entry.lift)).toEqual(['Lateral Raise', 'Arnold Press']);
  });

  it('keeps one still used, one the lifter changed, and one the substitute never was', () => {
    const changed = { ...standIn('Cable Curl'), sets: 4 };
    const pool = [rule('Arnold Press'), changed, standIn('Arnold Press'), standIn('Face Pull')];
    expect(dropUnusedStandIns(pool, ['Arnold Press', 'Cable Curl', undefined, ''], 'Shoulders')).toEqual(pool);
  });

  it('compares against a quality’s starting entry in a quality block', () => {
    const quality = { ...standIn('Bench Press'), repsLow: 3, repsHigh: 5 };
    expect(dropUnusedStandIns([quality], ['Bench Press'], 'Maximal strength')).toEqual([]);
    expect(dropUnusedStandIns([standIn('Bench Press')], ['Bench Press'], 'Maximal strength')).toHaveLength(1);
  });
});
