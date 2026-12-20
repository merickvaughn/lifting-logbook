import type { BarbellComplexResponse } from '@lifting-logbook/types';
import { nonCycleTimerPlans } from './nonCycleComplex';

const BEAR: BarbellComplexResponse = {
  id: 'c-bear',
  name: 'Bear',
  components: [
    { lift: 'Power Clean', reps: 1, name: 'Power Clean' },
    { lift: 'Front Squat', reps: 2, name: 'Front Squat' },
  ],
  interval: { workSeconds: 60, restSeconds: 30, rounds: 3 },
  trainingMax: null,
  createdAt: '2026-12-03T00:00:00.000Z',
};

describe('nonCycleTimerPlans (#1571)', () => {
  it('describes each round by the complex’s lifts and reps, not a weight the plan doesn’t know', () => {
    const [plan] = nonCycleTimerPlans([BEAR], 'lbs');
    expect(plan?.tm).toBeUndefined();
    expect(plan?.sets.map((s) => [s.setLabel, s.spec])).toEqual([
      ['Round 1', 'Power Clean × 1, Front Squat × 2'],
      ['Round 2', 'Power Clean × 1, Front Squat × 2'],
      ['Round 3', 'Power Clean × 1, Front Squat × 2'],
    ]);
  });

  it('shows a complex’s own max as its training max, and leaves out a complex without timing', () => {
    const plans = nonCycleTimerPlans([{ ...BEAR, trainingMax: 67.5 }, { ...BEAR, id: 'c-untimed', interval: null }], 'lbs');
    expect(plans).toHaveLength(1);
    expect(plans[0]?.tm).toBe('Training max: 67.5 lbs');
  });
});
