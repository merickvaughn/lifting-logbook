import { EMPTY_BAR, PRESET_BASE_SPECS, builtInComplexFor, complexLift, convertWeight } from '@lifting-logbook/core';
import type { BarbellComplexResponse, LiftingProgramSpecResponse } from '@lifting-logbook/types';
import { buildLiftDetails, computePlannedSets, planLift } from './workoutPlan';

// A planned barbell set is never lighter than the empty bar (#2094).

const javorek1 = builtInComplexFor('javorek-1');
const JAVOREK_1: BarbellComplexResponse = {
  id: 'javorek-1',
  name: javorek1?.name ?? '',
  components: (javorek1?.components ?? []).map((c) => ({ ...c, name: c.lift })),
  interval: null,
  trainingMax: null,
  createdAt: '2026-12-01T00:00:00.000Z',
};

/** Javorek Complex 1 in week 3: four rounds, ascending, the top one at 60% of the weakest max. */
const week3Row = (PRESET_BASE_SPECS['javorek-complexes'] ?? []).find(
  (r) => r.week === 3 && r.lift === complexLift('javorek-1'),
) as LiftingProgramSpecResponse;

const maxes = JAVOREK_1.components.map(({ lift }) => ({
  lift,
  // Upright Row is the weakest, at 60.
  weight: lift === 'Upright Row' ? 60 : 135,
  dateUpdated: '2026-12-01',
}));
const workout = { week: 3, offset: 0, lifts: [{ lift: complexLift('javorek-1'), sets: [], planned: true }] };

describe('the empty bar (#2094)', () => {
  it('plans no round of Javorek Complex 1 in week 3 under 45 lb from a weakest max of 60', () => {
    expect(week3Row.sets).toBe(4);
    const [detail] = buildLiftDetails(workout, [week3Row], maxes, [], [JAVOREK_1]);

    expect(detail?.complex?.limitingLift).toBe('Upright Row');
    const weights = detail?.plannedSets.map((s) => s.weight) ?? [];
    expect(weights).toHaveLength(4);
    // 60% of 60 is 36, so every round would plan at 25 to 35 lb without the floor.
    expect(weights).toEqual([45, 45, 45, 45]);
  });

  it('keeps a round already over the bar where it is', () => {
    const heavy = maxes.map((m) => ({ ...m, weight: 200 }));
    const [detail] = buildLiftDetails(workout, [week3Row], heavy, [], [JAVOREK_1]);
    // 60% of 200 is 120: rounds at 70%, 80%, 90% and 100% of it.
    expect(detail?.plannedSets.map((s) => s.weight)).toEqual([85, 95, 110, 120]);
  });

  it('floors at a 20 kg bar for a lifter in kilograms', () => {
    const [detail] = buildLiftDetails(workout, [week3Row], maxes, [], [JAVOREK_1], 'kg');
    const twentyKg = convertWeight(EMPTY_BAR.kg, 'kg', 'lbs');
    expect(twentyKg).toBeCloseTo(44.09, 2);
    expect(detail?.plannedSets.map((s) => s.weight)).toEqual([twentyKg, twentyKg, twentyKg, twentyKg]);
  });

  const lightRow = (lift: string): LiftingProgramSpecResponse => ({
    week: 1, lift, order: 1, offset: 0, increment: 5, sets: 1, reps: 5, amrap: false,
    warmUpPct: '0.5', wtDecrementPct: 0, activation: '',
  });

  it('floors a barbell lift’s warm-up and work sets, named by catalog name or slot name', () => {
    expect(computePlannedSets(lightRow('Bench Press'), 40).map((s) => s.weight)).toEqual([45, 45]);
    expect(planLift(lightRow('Squat'), 40).map((s) => s.weight)).toEqual([45, 45]);
  });

  it.each([
    ['a dumbbell lift', 'Dumbbell Bench Press'],
    ['a bodyweight lift', 'Chin-up'],
    ['a machine or cable lift', 'Lat Pulldown'],
    ['a custom lift', 'My Own Lift'],
  ])('does not floor %s', (_, lift) => {
    // 50% of 40 is 20, then 40.
    expect(computePlannedSets(lightRow(lift), 40).map((s) => s.weight)).toEqual([20, 40]);
  });

  it('plans nothing as 0, not as the bar, for a barbell lift with no max', () => {
    expect(computePlannedSets(lightRow('Bench Press'), 0).map((s) => s.weight)).toEqual([0, 0]);
  });
});
