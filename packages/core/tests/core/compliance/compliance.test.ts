import { SKIP_REASONS } from '@lifting-logbook/types/values';

import {
  complianceWindowStart,
  computeCompliance,
  isLegitimateSkipReason,
  RECURRENCE_CAUSES,
  SKIP_REASON_LABELS,
  skipReasonCounts,
  type ComplianceWorkout,
} from '../../../src/compliance';

const TODAY = '2026-12-30';
const logged = (date: string): ComplianceWorkout => ({ date, logged: true, skipped: false });
const missed = (date: string): ComplianceWorkout => ({ date, logged: false, skipped: false });
const skipped = (date: string, skipReason: ComplianceWorkout['skipReason'] = null): ComplianceWorkout => ({
  date,
  logged: false,
  skipped: true,
  skipReason,
});

describe('skip reasons (#3341)', () => {
  it('labels every reason, in the list order', () => {
    // spec: requirement-320
    expect(Object.keys(SKIP_REASON_LABELS)).toEqual([...SKIP_REASONS]);
    expect(SKIP_REASONS.map((r) => SKIP_REASON_LABELS[r])).toEqual([
      'Injury',
      'Excessive fatigue',
      'Illness',
      'Travel',
      'Schedule conflict',
      'Other',
    ]);
  });

  it('counts Injury, Excessive fatigue and Illness as legitimate, and nothing else', () => {
    // spec: rule-332
    expect(SKIP_REASONS.filter(isLegitimateSkipReason)).toEqual(['injury', 'excessive_fatigue', 'illness']);
    expect(isLegitimateSkipReason(null)).toBe(false);
    expect(isLegitimateSkipReason(undefined)).toBe(false);
  });

  it('points each legitimate reason, and only those, at a cause', () => {
    // spec: requirement-324
    expect(RECURRENCE_CAUSES).toEqual({
      injury: ['intensity_and_volume'],
      excessive_fatigue: ['nutrition_and_recovery', 'intensity_and_volume'],
      illness: ['nutrition_and_recovery'],
    });
  });
});

describe('computeCompliance (#3341)', () => {
  // spec: rule-331
  it('windows the 91 days ending today', () => {
    expect(complianceWindowStart(TODAY)).toBe('2026-10-01');
    const c = computeCompliance([missed('2026-09-30'), logged('2026-10-01')], TODAY);
    expect(c).toMatchObject({ windowStart: '2026-10-01', windowEnd: TODAY, due: 1, done: 1 });
  });

  it('reads 100% for a perfect run', () => {
    expect(computeCompliance([logged('2026-12-01'), logged('2026-12-03'), logged('2026-12-05')], TODAY)).toMatchObject({
      due: 3,
      done: 3,
      missed: 0,
      percent: 100,
    });
  });

  it("never counts an upcoming workout, or today's without sets, but counts today's with sets", () => {
    const workouts = [logged('2026-12-28'), missed(TODAY), missed('2027-01-02'), skipped('2027-01-04', 'travel')];
    expect(computeCompliance(workouts, TODAY)).toMatchObject({ due: 1, done: 1, percent: 100 });
    expect(computeCompliance([logged('2026-12-28'), logged(TODAY)], TODAY)).toMatchObject({ due: 2, done: 2 });
  });

  it('counts a skip as missed, and a legitimate one apart as well', () => {
    const workouts = [
      logged('2026-12-01'),
      logged('2026-12-02'),
      logged('2026-12-03'),
      logged('2026-12-04'),
      logged('2026-12-05'),
      logged('2026-12-06'),
      missed('2026-12-07'),
      skipped('2026-12-08', 'injury'),
      skipped('2026-12-09', 'travel'),
      skipped('2026-12-10'),
    ];
    expect(computeCompliance(workouts, TODAY)).toEqual({
      windowStart: '2026-10-01',
      windowEnd: TODAY,
      due: 10,
      done: 6,
      missed: 4,
      legitimateMisses: 1,
      percent: 60,
      missedWorkouts: [workouts[9], workouts[8], workouts[7], workouts[6]],
    });
  });

  // spec: requirement-353
  it('returns the missed workouts in the window, newest first, as the caller gave them', () => {
    type Named = ComplianceWorkout & { name: string };
    const workouts: Named[] = [
      { ...missed('2026-09-30'), name: 'before the window' },
      { ...missed('2026-10-07'), name: 'first program' },
      { ...logged('2026-12-01'), name: 'done' },
      { ...skipped('2026-12-03', 'travel'), name: 'skipped' },
      { ...missed('2026-12-03'), name: 'same day' },
      { ...missed(TODAY), name: 'today, not yet due' },
    ];
    expect(computeCompliance(workouts, TODAY).missedWorkouts.map((w) => w.name)).toEqual(['skipped', 'same day', 'first program']);
  });

  it('counts a partly logged workout that was also skipped as done', () => {
    expect(computeCompliance([{ date: '2026-12-01', logged: true, skipped: true, skipReason: 'injury' }], TODAY)).toMatchObject({
      done: 1,
      legitimateMisses: 0,
    });
  });

  it('counts workouts from every macrocycle in the window together', () => {
    // Two programs' macrocycles: the caller passes all their workouts as one list.
    const first = [logged('2026-10-05'), missed('2026-10-07')];
    const second = [logged('2026-12-01'), logged('2026-12-03'), logged('2026-12-05')];
    expect(computeCompliance([...first, ...second], TODAY)).toMatchObject({ due: 5, done: 4, percent: 80 });
  });

  it('rounds to a whole percent', () => {
    expect(computeCompliance([logged('2026-12-01'), logged('2026-12-02'), missed('2026-12-03')], TODAY).percent).toBe(67);
  });

  it('gives no figure with nothing due', () => {
    expect(computeCompliance([missed('2027-01-05')], TODAY)).toMatchObject({ due: 0, done: 0, missed: 0, percent: null });
    expect(computeCompliance([], TODAY).percent).toBeNull();
  });
});

describe('skipReasonCounts (#3341)', () => {
  // spec: rule-333
  it('counts each reason across macrocycles, in list order with no-reason skips last', () => {
    const counts = skipReasonCounts([
      { macrocycleKey: 'a', reason: null },
      { macrocycleKey: 'a', reason: 'travel' },
      { macrocycleKey: 'b', reason: 'travel' },
      { macrocycleKey: 'a', reason: 'injury' },
    ]);
    expect(counts).toEqual([
      { reason: 'injury', count: 1, macrocycles: 1, recurring: false },
      { reason: 'travel', count: 2, macrocycles: 2, recurring: false },
      { reason: null, count: 1, macrocycles: 1, recurring: false },
    ]);
  });

  it('flags a legitimate reason in two or more macrocycles as recurring', () => {
    const counts = skipReasonCounts([
      { macrocycleKey: '5-3-1#1', reason: 'excessive_fatigue' },
      { macrocycleKey: 'rpt#1', reason: 'excessive_fatigue' },
    ]);
    expect(counts).toEqual([{ reason: 'excessive_fatigue', count: 2, macrocycles: 2, recurring: true }]);
  });

  it('does not flag one reason repeated within a single macrocycle', () => {
    const counts = skipReasonCounts([
      { macrocycleKey: 'a', reason: 'illness' },
      { macrocycleKey: 'a', reason: 'illness' },
      { macrocycleKey: 'a', reason: 'illness' },
    ]);
    expect(counts).toEqual([{ reason: 'illness', count: 3, macrocycles: 1, recurring: false }]);
  });

  it('never flags a reason that is not legitimate, however often it recurs', () => {
    const counts = skipReasonCounts(['a', 'b', 'c'].map((macrocycleKey) => ({ macrocycleKey, reason: 'other' as const })));
    expect(counts[0]).toMatchObject({ reason: 'other', macrocycles: 3, recurring: false });
    expect(skipReasonCounts(['a', 'b'].map((macrocycleKey) => ({ macrocycleKey, reason: null })))[0]?.recurring).toBe(false);
  });

  it('returns nothing with no skips', () => {
    expect(skipReasonCounts([])).toEqual([]);
  });
});
