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

  it('gives each lift the starting prescription', () => {
    expect(defaultFocusPool('Biceps')).toEqual(
      ['Cable Curl', 'Wide-Grip Cable Curl', 'Hammer Curl'].map((lift) => defaultPoolEntry(lift)),
    );
  });

  // The rule (#2336): fewest primary muscles outside the area, then the area listed first, then
  // catalog order. A catalog change that moves one of these changes what new blocks start with.
  it.each([
    ['Shoulders', ['Face Pull', 'Lateral Raise', 'Arnold Press']],
    ['Biceps', ['Cable Curl', 'Wide-Grip Cable Curl', 'Hammer Curl']],
    ['Triceps', ['Rope Pushdown', 'Overhead Extension', 'Skull Crusher']],
    ['Back', ['Lat Pulldown', 'Dumbbell Row', 'Cable Row']],
    ['Chest', ['Incline Dumbbell Press', 'Dumbbell Bench Press', 'Cable Fly']],
    ['Calves', ['Calf Raise', 'Seated Calf Raise']],
    // Kettlebell Swing lists Glutes first, so it beats the lunges and Good Morning, which also have
    // one other primary muscle; High-pull Snatch comes earlier in the catalog but has two.
    ['Glutes', ['Hip Thrust', 'Cable Pull-Through', 'Kettlebell Swing']],
    ['Core', ['Cable Crunch', 'Hanging Leg Raise', 'Cable Woodchop']],
    ['Quads', ['Goblet Squat', 'Reverse Lunge', 'Dumbbell Lunge']],
    ['Hamstrings', ['Leg Curl', 'Good Morning', 'Single-Leg Romanian Deadlift']],
    ['Forearms', ['Wrist Curl', 'Reverse Wrist Curl']],
  ] as const)('starts %s with the lifts that train it most specifically', (area, lifts) => {
    expect(defaultFocusPool(area).map((entry) => entry.lift)).toEqual(lifts);
  });

  it('gives no two areas the same default lift', () => {
    const areaOf = new Map<string, string>();
    const shared: string[] = [];
    for (const area of FOCUS_AREAS) {
      for (const { lift } of defaultFocusPool(area)) {
        const other = areaOf.get(lift);
        if (other) shared.push(`${lift}: ${other} and ${area}`);
        areaOf.set(lift, area);
      }
    }
    expect(areaOf.size).toBeGreaterThan(FOCUS_AREAS.length);
    expect(shared).toEqual([]);
  });

  // #2298: every pool entry gets a sets-and-reps-at-a-weight prescription, which a timed lift
  // (Battle Ropes, Plank, Dead Hang) can't use. Forearms' first catalog accessories are timed (#2273).
  it.each(FOCUS_AREAS)('never picks a timed (manual-progression) lift for %s', (area) => {
    for (const entry of defaultFocusPool(area)) {
      const lift = LIFT_CATALOG.find((candidate) => candidate.name === entry.lift);
      expect(lift?.progression.type).not.toBe('manual');
    }
  });

  it('never picks a compound, even when one trains the area', () => {
    const lifts = defaultFocusPool('Chest').map((entry) => entry.lift);
    expect(lifts).not.toContain('Bench Press');
  });
});
