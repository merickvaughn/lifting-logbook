import { FOCUS_AREAS, STRENGTH_QUALITIES } from '@lifting-logbook/types/values';
import { LIFT_CATALOG } from '@src/core';

/** The catalog lifts tagged with `quality`, in catalog order. */
const liftsFor = (quality: string) =>
  LIFT_CATALOG.filter((lift) => (lift.qualities as readonly string[]).includes(quality)).map((lift) => lift.name);

describe('strength qualities (#2306)', () => {
  it('lists the eight qualities', () => {
    expect(STRENGTH_QUALITIES).toEqual([
      'Maximal strength',
      'Power',
      'Isometric strength',
      'Eccentric strength',
      'Strength endurance',
      'Grip',
      'Unilateral and stability',
      'Rotational',
    ]);
  });

  it('shares no name with a focus area, since a focus block targets one or the other', () => {
    const areas: readonly string[] = FOCUS_AREAS;
    expect(STRENGTH_QUALITIES.filter((quality) => areas.includes(quality))).toEqual([]);
  });

  it('gives every catalog lift a list of distinct, known qualities', () => {
    for (const lift of LIFT_CATALOG) {
      const { name, qualities } = lift;
      // A lift added without the field fails here by name; an empty list is a deliberate "none".
      expect({ name, hasList: Array.isArray(qualities) }).toEqual({ name, hasList: true });
      expect(new Set(qualities).size).toBe(qualities.length);
      for (const quality of qualities) expect(STRENGTH_QUALITIES).toContain(quality);
    }
  });

  // The research report's tables, plus Clean and Press, which follows Power Clean.
  it.each([
    [
      'Maximal strength',
      [
        'Back Squat', 'Front Squat', 'Deadlift', 'Romanian Deadlift', 'Good Morning', 'Power Clean', 'Clean and Press',
        'Overhead Press', 'Dip', 'Bench Press', 'Incline Bench Press', 'Chin-up', 'Pull-up', 'Barbell Row',
      ],
    ],
    [
      'Power',
      [
        'Power Clean', 'Clean and Press', 'High-pull Snatch', 'Kettlebell Swing', 'Push Press',
        'Medicine Ball Rotational Throw', 'Jump Squat', 'Broad Jump', 'Jump Shrug', 'Plyometric Push-up',
      ],
    ],
    [
      'Isometric strength',
      [
        "Farmer's Carry", 'Pallof Press', 'Isometric Mid-Thigh Pull', 'Copenhagen Adduction', 'Plank', 'Dead Hang',
        'Barbell Hold', 'Suitcase Carry', 'Landmine Anti-Rotation Press',
      ],
    ],
    ['Eccentric strength', ['Nordic Hamstring Curl', 'Copenhagen Adduction']],
    [
      'Strength endurance',
      ['Goblet Squat', 'Dumbbell Lunge', 'Dip', 'Chin-up', 'Pull-up', "Farmer's Carry", 'Push-up', 'Inverted Row'],
    ],
    ['Grip', ["Farmer's Carry", 'Hammer Curl', 'Dead Hang', 'Barbell Hold', 'Suitcase Carry']],
    [
      'Unilateral and stability',
      [
        'Reverse Lunge', 'Dumbbell Lunge', 'Dumbbell Row', 'Copenhagen Adduction', 'Bulgarian Split Squat',
        'Single-Leg Romanian Deadlift', 'Suitcase Carry',
      ],
    ],
    [
      'Rotational',
      [
        'Cable Woodchop', 'Pallof Press', 'Landmine Rotation', 'Landmine Press', 'Medicine Ball Rotational Throw',
        'Low-to-High Cable Lift', 'Landmine Rotational Press', 'Landmine Anti-Rotation Press',
      ],
    ],
  ])('tags the lifts that train %s', (quality, lifts) => {
    expect(liftsFor(quality)).toEqual(lifts);
  });

  it('lists a lift’s main quality first', () => {
    const qualitiesOf = (name: string) => LIFT_CATALOG.find((lift) => lift.name === name)?.qualities;
    expect(qualitiesOf('Power Clean')).toEqual(['Power', 'Maximal strength']);
    expect(qualitiesOf('Dead Hang')).toEqual(['Grip', 'Isometric strength']);
    expect(qualitiesOf('Pallof Press')).toEqual(['Rotational', 'Isometric strength']);
    expect(qualitiesOf('Cable Curl')).toEqual([]);
  });
});
