import { FOCUS_AREAS, FOCUS_AREA_MUSCLES, STRENGTH_QUALITIES } from '@lifting-logbook/types/values';
import {
  DEFAULT_FOCUS_POOL_SIZE,
  LIFT_CATALOG,
  defaultFocusPool,
  defaultPoolEntry,
  focusPoolEntryFor,
  focusSettingsFor,
  isLiftDoable,
} from '@src/core';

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
    // #2845: Cable Lateral Raise trains Side Delts alone, like Lateral Raise, and comes after it.
    ['Shoulders', ['Face Pull', 'Lateral Raise', 'Cable Lateral Raise']],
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

// Strength qualities (#2306).
describe('a strength quality', () => {
  // The rule: lifts it is the main quality of first, then catalog order, one per movement pattern
  // while there are enough. A catalog change that moves one of these changes what new blocks start with.
  it.each([
    ['Maximal strength', ['Back Squat 3-5', 'Deadlift 3-5', 'Overhead Press 3-5']],
    ['Power', ['Power Clean 3-5', 'Clean and Press 3-5', 'Push Press 3-5']],
    ['Isometric strength', ['Isometric Mid-Thigh Pull 1-1', 'Plank 1-1', "Farmer's Carry 1-1"]],
    ['Eccentric strength', ['Nordic Hamstring Curl 5-8', 'Copenhagen Adduction 5-8']],
    ['Strength endurance', ['Goblet Squat 15-20', 'Push-up 15-20', 'Inverted Row 15-20']],
    ['Grip', ["Farmer's Carry 1-1", 'Hammer Curl 10-12', 'Dead Hang 1-1']],
    ['Unilateral and stability', ['Reverse Lunge 10-12', 'Dumbbell Row 10-12', 'Single-Leg Romanian Deadlift 10-12']],
    ['Rotational', ['Cable Woodchop 10-12', 'Pallof Press 10-12', 'Landmine Rotation 10-12']],
  ] as const)('starts %s with these lifts and reps', (quality, lifts) => {
    expect(defaultFocusPool(quality).map((e) => `${e.lift} ${e.repsLow}-${e.repsHigh}`)).toEqual(lifts);
  });

  it.each(STRENGTH_QUALITIES)('leaves each %s lift out of a workout that already plans it', (quality) => {
    for (const entry of defaultFocusPool(quality)) expect(entry).toMatchObject({ include: 'rule', ruleLift: entry.lift });
  });
});

it.each([
  ['Maximal strength', [25, 25, 25]],
  ['Power', [25, 25, 25]],
  ['Isometric strength', [0, 0, 0]],
  ['Eccentric strength', [0, 0]],
  // Goblet Squat, then Push-up and Inverted Row.
  ['Strength endurance', [25, 0, 0]],
  // Hammer Curl is between a carry and a hang.
  ['Grip', [0, 25, 0]],
  ['Unilateral and stability', [25, 25, 25]],
  ['Rotational', [25, 25, 25]],
] as const)('starts %s with no weight on a hold, a carry or a bodyweight lift', (quality, weights) => {
  expect(defaultFocusPool(quality).map((e) => e.weight)).toEqual(weights);
});

// A lift a lifter adds or picks (#2702) starts as the block's own lifts would.
describe('focusPoolEntryFor', () => {
  it('is the default entry for an area', () => {
    expect(focusPoolEntryFor('Bench Press', 'Chest')).toEqual(defaultPoolEntry('Bench Press'));
  });

  it('takes a strength quality’s starting reps', () => {
    expect(focusPoolEntryFor('Bench Press', 'Maximal strength')).toMatchObject({ repsLow: 3, repsHigh: 5, weight: 25 });
    expect(focusPoolEntryFor('Bench Press', 'Strength endurance')).toMatchObject({ repsLow: 15, repsHigh: 20 });
  });

  it('holds a carry for one rep with no made-up weight in a held quality', () => {
    expect(focusPoolEntryFor("Farmer's Carry", 'Grip')).toMatchObject({ repsLow: 1, repsHigh: 1, weight: 0 });
  });

  it('gives a bodyweight lift no starting weight, and keeps a quality’s own pool entries as before', () => {
    expect(focusPoolEntryFor('Push-up', 'Chest')).toMatchObject({ weight: 0 });
    for (const entry of defaultFocusPool('Maximal strength')) {
      expect(entry).toEqual({ ...focusPoolEntryFor(entry.lift, 'Maximal strength'), include: 'rule', ruleLift: entry.lift });
    }
  });
});

// Equipment (#2289): the owner's worked example in the Available Equipment proposal. A barbell and
// plates, an adjustable bench, a rack with a chin-up bar and dip bars, and a single-pulley cable tower.
const OWNER = ['barbell', 'adjustable-bench', 'rack', 'pull-up-bar', 'dip-bars', 'cable-single'] as const;

describe('a pool for the equipment the lifter has', () => {
  // Lifts the owner can't do drop out before the top 3 are taken, so the next ones move up.
  it.each([
    ['Shoulders', ['Face Pull', 'Lateral Raise', 'Cable Lateral Raise']],
    ['Biceps', ['Cable Curl', 'Wide-Grip Cable Curl', 'Hammer Curl']],
    ['Triceps', ['Rope Pushdown', 'Overhead Extension', 'Skull Crusher']],
    ['Back', ['Lat Pulldown', 'Cable Row', 'Straight-Arm Pulldown']],
    ['Chest', ['Cable Fly', 'Push-up']],
    ['Calves', ['Calf Raise']],
    ['Glutes', ['Hip Thrust', 'Cable Pull-Through', 'Reverse Lunge']],
    ['Core', ['Cable Crunch', 'Hanging Leg Raise', 'Cable Woodchop']],
    ['Quads', ['Reverse Lunge', 'Thruster', 'Bulgarian Split Squat']],
    ['Hamstrings', ['Good Morning', 'Single-Leg Romanian Deadlift', 'High-pull Snatch']],
    ['Forearms', ['Wrist Curl', 'Reverse Wrist Curl']],
    ['Maximal strength', ['Back Squat', 'Deadlift', 'Overhead Press']],
    ['Power', ['Power Clean', 'Clean and Press', 'Push Press']],
    ['Isometric strength', ['Isometric Mid-Thigh Pull', 'Plank', 'Pallof Press']],
    ['Eccentric strength', ['Nordic Hamstring Curl', 'Copenhagen Adduction']],
    ['Strength endurance', ['Push-up', 'Inverted Row', 'Dip']],
    ['Grip', ['Hammer Curl', 'Dead Hang', 'Barbell Hold']],
    ['Unilateral and stability', ['Reverse Lunge', 'Single-Leg Romanian Deadlift', 'Suitcase Carry']],
    ['Rotational', ['Cable Woodchop', 'Pallof Press', 'Landmine Rotation']],
  ] as const)("starts %s from the lifts the owner's equipment can do", (target, lifts) => {
    expect(defaultFocusPool(target, OWNER).map((entry) => entry.lift)).toEqual(lifts);
  });

  it.each([...FOCUS_AREAS, ...STRENGTH_QUALITIES])('picks only lifts the equipment can do for %s', (target) => {
    for (const { lift } of defaultFocusPool(target, OWNER)) expect(isLiftDoable(lift, OWNER)).toBe(true);
  });

  it.each([...FOCUS_AREAS, ...STRENGTH_QUALITIES])('is the pool of today for %s with no saved list', (target) => {
    expect(defaultFocusPool(target, undefined)).toEqual(defaultFocusPool(target));
  });

  it('picks only lifts that need nothing from a list saved empty, which can leave none', () => {
    expect(defaultFocusPool('Chest', []).map((entry) => entry.lift)).toEqual(['Push-up']);
    expect(defaultFocusPool('Biceps', [])).toEqual([]);
    expect(defaultFocusPool('Biceps')).not.toEqual([]);
  });

  it('keeps a quality lift starting on its rule and reps', () => {
    expect(defaultFocusPool('Strength endurance', OWNER)[0]).toMatchObject({
      lift: 'Push-up',
      include: 'rule',
      ruleLift: 'Push-up',
      repsLow: 15,
      repsHigh: 20,
      weight: 0,
    });
  });

  it('gives focusSettingsFor the pool of the equipment, and the way to use it', () => {
    expect(focusSettingsFor('Chest', undefined, OWNER).pool).toEqual(defaultFocusPool('Chest', OWNER));
    // With nothing doable, no lift is a hold or a carry, so nothing says to progress by hand.
    expect(focusSettingsFor('Grip', undefined, [])).toEqual({ selection: 'rotate', progression: 'double', pool: [] });
  });
});

describe('focusSettingsFor', () => {
  const current = { area: 'Back', selection: 'fixed', progression: 'rpe' } as const;

  it('progresses a quality by hand when a default lift is a hold, a carry or a jump', () => {
    expect(focusSettingsFor('Grip')).toMatchObject({ selection: 'rotate', progression: 'manual' });
    expect(focusSettingsFor('Power')).toMatchObject({ selection: 'rotate', progression: 'double' });
  });

  it('keeps how a block uses its lifts from one area to another', () => {
    expect(focusSettingsFor('Chest', current)).toEqual({
      selection: 'fixed',
      progression: 'rpe',
      pool: defaultFocusPool('Chest'),
    });
  });

  it("takes the new target's own to, from and between qualities", () => {
    expect(focusSettingsFor('Grip', current)).toMatchObject({ selection: 'rotate', progression: 'manual' });
    const grip = { area: 'Grip', selection: 'rotate', progression: 'manual' } as const;
    expect(focusSettingsFor('Chest', grip)).toMatchObject({ selection: 'rules', progression: 'double' });
    expect(focusSettingsFor('Power', grip)).toMatchObject({ selection: 'rotate', progression: 'double' });
  });
});
