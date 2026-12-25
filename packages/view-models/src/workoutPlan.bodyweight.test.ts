import { BODY_WEIGHT_ONLY, BODY_WEIGHT_UNKNOWN, formatPlannedWeight } from './workoutPlan';

// The workout details page's planned weights for a bodyweight lift (#1326, #2935).
describe('formatPlannedWeight on a bodyweight lift', () => {
  const work = (weight: number) => ({ type: 'work' as const, weight });

  it('reads a working set with nothing added as body weight (#2935)', () => {
    expect(formatPlannedWeight(work(180), { bodyweight: { bodyWeight: 180 } }, 'lbs')).toBe(BODY_WEIGHT_ONLY);
    expect(formatPlannedWeight(work(170), { bodyweight: { bodyWeight: 180 } }, 'lbs')).toBe('Body weight');
  });

  it('reads a planned total of 0 as body weight, with no weigh-in too (#2935)', () => {
    expect(formatPlannedWeight(work(0), { bodyweight: { bodyWeight: null } }, 'lbs')).toBe('Body weight');
    expect(formatPlannedWeight(work(0), { bodyweight: { bodyWeight: 180 } }, 'lbs')).toBe('Body weight');
  });

  it('still shows added load, and says when a loaded set has no weigh-in', () => {
    expect(formatPlannedWeight(work(225), { bodyweight: { bodyWeight: 180 } }, 'lbs')).toBe('+45 lbs');
    expect(formatPlannedWeight(work(225), { bodyweight: { bodyWeight: null } }, 'lbs')).toBe(BODY_WEIGHT_UNKNOWN);
  });

  it('leaves warm-ups at or under body weight as BW, and a barbell lift at its load', () => {
    expect(formatPlannedWeight({ type: 'warmup', weight: 150 }, { bodyweight: { bodyWeight: 180 } }, 'lbs')).toBe('BW');
    expect(formatPlannedWeight(work(0), {}, 'lbs')).toBe('0 lbs');
  });
});
