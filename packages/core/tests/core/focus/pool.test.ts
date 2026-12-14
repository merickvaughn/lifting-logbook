import { FOCUS_AREAS, FOCUS_AREA_MUSCLES } from '@lifting-logbook/types/values';
import { DEFAULT_FOCUS_POOL_SIZE, LIFT_CATALOG, defaultFocusPool, defaultPoolEntry } from '@src/core';

describe('defaultFocusPool', () => {
  it.each(FOCUS_AREAS)('gives %s a non-empty pool of catalog accessories that train it', (area) => {
    const pool = defaultFocusPool(area);
    expect(pool.length).toBeGreaterThan(0);
    expect(pool.length).toBeLessThanOrEqual(DEFAULT_FOCUS_POOL_SIZE);
    const groups: readonly string[] = FOCUS_AREA_MUSCLES[area];
    for (const entry of pool) {
      const lift = LIFT_CATALOG.find((candidate) => candidate.name === entry.lift);
      expect(lift?.classification).toBe('accessory');
      expect(lift?.muscles.primary.some((muscle) => groups.includes(muscle))).toBe(true);
    }
  });

  it('takes lifts in catalog order with the starting prescription', () => {
    const expected = LIFT_CATALOG.filter(
      (lift) => lift.classification === 'accessory' && lift.muscles.primary.includes('Biceps'),
    )
      .slice(0, DEFAULT_FOCUS_POOL_SIZE)
      .map((lift) => defaultPoolEntry(lift.name));
    expect(defaultFocusPool('Biceps')).toEqual(expected);
  });

  // #2298: every pool entry gets a sets-and-reps-at-a-weight prescription, which a timed lift
  // (Battle Ropes, Plank, Dead Hang) can't use. The catalog's order keeps them out of every pool:
  // this fails if a timed accessory lands among an area's first matches.
  it.each(FOCUS_AREAS)('never picks a timed (manual-progression) lift for %s', (area) => {
    for (const entry of defaultFocusPool(area)) {
      const lift = LIFT_CATALOG.find((candidate) => candidate.name === entry.lift);
      expect(lift?.progression.type).not.toBe('manual');
    }
  });

  // #2298 added its lifts at the end of the catalog so that no area's existing pool shifts. Core
  // had two lifts, so it gains the first new rep-based Core lift as its third. Forearms (#2273) had
  // no rep-based accessory before #2298, so its pool comes only from the wrist curls added after it.
  // The expected pool here doesn't skip timed lifts, so this also proves that skipping them
  // (#2273) changes no other area's pool.
  it.each(FOCUS_AREAS.filter((area) => area !== 'Core' && area !== 'Forearms'))('keeps %s\'s pool as it was before #2298', (area) => {
    const firstNew = LIFT_CATALOG.findIndex((lift) => lift.id === 'cable-woodchop');
    expect(firstNew).toBeGreaterThan(0);
    const before = LIFT_CATALOG.slice(0, firstNew);
    const groups: readonly string[] = FOCUS_AREA_MUSCLES[area];
    const expected = before
      .filter((lift) => lift.classification === 'accessory' && lift.muscles.primary.some((m) => groups.includes(m)))
      .slice(0, DEFAULT_FOCUS_POOL_SIZE)
      .map((lift) => lift.name);
    expect(defaultFocusPool(area).map((entry) => entry.lift)).toEqual(expected);
  });

  it('gives Core Cable Woodchop as its third lift (#2298)', () => {
    expect(defaultFocusPool('Core').map((entry) => entry.lift)).toEqual(['Cable Crunch', 'Hanging Leg Raise', 'Cable Woodchop']);
  });

  // #2273: the three areas a physique finding on the thigh or forearm maps to.
  it.each(['Quads', 'Hamstrings', 'Forearms'] as const)('gives %s at least two lifts', (area) => {
    expect(defaultFocusPool(area).length).toBeGreaterThanOrEqual(2);
  });

  it('gives Forearms the wrist curls, skipping its timed accessories (#2273)', () => {
    expect(defaultFocusPool('Forearms').map((entry) => entry.lift)).toEqual(['Wrist Curl', 'Reverse Wrist Curl']);
  });

  it('never picks a compound, even when one trains the area', () => {
    const lifts = defaultFocusPool('Chest').map((entry) => entry.lift);
    expect(lifts).not.toContain('Bench Press');
  });
});
