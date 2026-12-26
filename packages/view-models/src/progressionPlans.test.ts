import type { LiftingProgramSpecResponse, LiftMetadataResponse, WorkoutLiftResponse } from '@lifting-logbook/types';
import {
  liftsToPlan,
  liftsToPlanReadToday,
  needsProgressionSettings,
  progressionPlans,
  type ProgressionSettings,
} from './progressionPlans';

const row = (overrides: Partial<LiftingProgramSpecResponse> = {}): LiftingProgramSpecResponse => ({
  week: 1,
  lift: 'Squat',
  order: 1,
  offset: 0,
  increment: 5,
  sets: 3,
  reps: 5,
  amrap: false,
  warmUpPct: '',
  wtDecrementPct: 0,
  activation: '',
  ...overrides,
});

const lift = (name: string, extra: Partial<WorkoutLiftResponse> = {}): WorkoutLiftResponse =>
  ({ lift: name, sets: [], planned: true, ...extra }) as WorkoutLiftResponse;

const loggedSet = { id: 'r1', setNum: 1, weight: 50, reps: 12, amrap: false, notes: '' };

describe('liftsToPlan', () => {
  // A lift with no row, logged.
  const workout = { date: '2026-12-20', overrideDate: null, lifts: [lift('Squat'), lift('Curl', { planned: false, sets: [loggedSet] })] };
  const specs = [row(), undefined];

  it('reads the day only when a lift with no row is logged', () => {
    expect(liftsToPlanReadToday(workout, specs)).toBe(true);
    expect(liftsToPlanReadToday({ ...workout, lifts: [lift('Squat')] }, [row()])).toBe(false);
  });

  it('leaves a logged lift with no row as logged in a past workout', () => {
    expect(liftsToPlan(workout, specs, '2026-12-26')).toEqual([true, false]);
  });

  it('plans it in today’s workout or a later one', () => {
    expect(liftsToPlan(workout, specs, '2026-12-20')).toEqual([true, true]);
    expect(liftsToPlan(workout, specs, null)).toEqual([true, true]);
  });
});

describe('needsProgressionSettings', () => {
  it('needs settings when a lift to plan has a row with no type, or no row', () => {
    expect(needsProgressionSettings([true], [row({ progression: 'linear' })])).toBe(false);
    expect(needsProgressionSettings([true], [row()])).toBe(true);
    expect(needsProgressionSettings([false], [undefined])).toBe(false);
  });
});

describe('progressionPlans', () => {
  const workout = { date: '2026-12-20', overrideDate: null, lifts: [lift('Squat'), lift('Curl', { lastSession: { date: '2026-12-13', reps: [10, 9] } })] };
  const maxes = [{ lift: 'Squat', weight: 300, dateUpdated: '2026-12-01' }];

  it('resolves each lift from its row, then the catalog, with no settings', () => {
    const plans = progressionPlans(workout, [row({ increment: 10 }), undefined], maxes, [true, true], null);
    expect(plans[0]).toMatchObject({ rule: { increment: 10 }, maxDate: '2026-12-01' });
    expect(plans[1]?.rule.type).toBeDefined();
    expect(plans[1]?.maxDate).toBeUndefined();
  });

  it('plans none for a lift it doesn’t plan', () => {
    expect(progressionPlans(workout, [row(), undefined], maxes, [true, false], null)[1]).toBeUndefined();
  });

  it('takes a lift’s own progression from its settings, and a double lift’s last session', () => {
    const settings: ProgressionSettings = {
      user: { defaultProgression: null, defaultWeightIncrement: null },
      customLifts: [],
      liftMetadata: [{ lift: 'Curl', progression: 'double', repsLow: 8, repsHigh: 12, progressionIncrement: 2.5 } as unknown as LiftMetadataResponse],
    };
    const plans = progressionPlans(workout, [row(), undefined], maxes, [true, true], settings);
    expect(plans[1]).toMatchObject({
      rule: { type: 'double', repsLow: 8, repsHigh: 12, increment: 2.5 },
      lastSession: { date: '2026-12-13', reps: [10, 9] },
    });
  });
});
