import { buildTimerQueue, complexLift } from '@lifting-logbook/core';
// The complex's own clock is under test here; the lift change before it (#3064) has its own tests.
import { settingsWithoutLiftChange } from './support/seedSettingsWithoutLiftChange';
import type { BarbellComplexResponse, LiftingProgramSpecResponse } from '@lifting-logbook/types';
import { toTimerLiftPlans } from '@lifting-logbook/view-models/timer';
import { buildLiftDetails, describeInterval, intervalRounds, planComplex } from '@lifting-logbook/view-models';

// The owner's complex (#1556): 60 s work, 30 s rest, up to 10 rounds.
const TIMING = { workSeconds: 60, restSeconds: 30, rounds: 10 };
const ROW_CLEAN_PRESS: BarbellComplexResponse = {
  id: 'c-rcpf',
  name: 'Row, Clean, Press, Front Squat',
  components: [
    { lift: 'Barbell Row', reps: 8, name: 'Barbell Row' },
    { lift: 'Power Clean', reps: 5, name: 'Power Clean' },
    { lift: 'Push Press', reps: 8, name: 'Push Press' },
    { lift: 'Front Squat', reps: 12, name: 'Front Squat' },
  ],
  interval: TIMING,
  trainingMax: null,
  createdAt: '2026-12-03T00:00:00.000Z',
};

/** Three sets at half the lowest max, as a load percentage plans them (#1526). */
const row: LiftingProgramSpecResponse = {
  week: 1,
  lift: complexLift(ROW_CLEAN_PRESS.id),
  order: 1,
  offset: 0,
  increment: 5,
  sets: 3,
  reps: 1,
  amrap: false,
  warmUpPct: '',
  wtDecrementPct: 0,
  activation: '',
  loadPct: 0.5,
};

const workout = { week: 1, offset: 0, lifts: [{ lift: complexLift(ROW_CLEAN_PRESS.id), sets: [], planned: true }] };
const maxes = [
  { lift: 'Barbell Row', weight: 185, dateUpdated: '2026-11-20' },
  { lift: 'Power Clean', weight: 130, dateUpdated: '2026-11-20' },
  { lift: 'Push Press', weight: 155, dateUpdated: '2026-11-20' },
  { lift: 'Front Squat', weight: 205, dateUpdated: '2026-11-20' },
];

describe('a complex with interval timing (#1556)', () => {
  it('plans its rounds at the first working weight, in place of the row’s working sets', () => {
    const [detail] = buildLiftDetails(workout, [row], maxes, [], [ROW_CLEAN_PRESS]);
    expect(detail?.complex?.interval).toEqual(TIMING);
    expect(detail?.plannedSets).toHaveLength(10);
    expect(detail?.plannedSets.map((s) => [s.type, s.setLabel, s.weight])).toEqual(
      Array.from({ length: 10 }, (_, k) => ['work', `Round ${k + 1}`, 65]),
    );
    expect(detail?.workCount).toBe(10);
  });

  it('keeps the row’s warm-ups ahead of its rounds', () => {
    const [detail] = buildLiftDetails(workout, [{ ...row, warmUpPct: '0.4' }], maxes, [], [ROW_CLEAN_PRESS]);
    expect(detail?.plannedSets.map((s) => s.setLabel)).toEqual([
      'Warm-up 1',
      ...Array.from({ length: 10 }, (_, k) => `Round ${k + 1}`),
    ]);
  });

  it('times each round with its work and rest, with no "Get set" countdown', () => {
    const [plan] = toTimerLiftPlans(buildLiftDetails(workout, [row], maxes, [], [ROW_CLEAN_PRESS]), 'lbs', [], null);
    expect(plan?.lift).toBe('Row, Clean, Press, Front Squat');
    expect(plan?.durations).toEqual({ prep: 0, workSet: 60, restWork: 30 });
    expect(plan?.intervals).toBe(true);
  });

  it('counts 10 rounds of 60 s work with 30 s rest between them', () => {
    const plans = toTimerLiftPlans(buildLiftDetails(workout, [row], maxes, [], [ROW_CLEAN_PRESS]), 'lbs', [], null);
    const queue = buildTimerQueue(plans, settingsWithoutLiftChange());
    expect(queue.map((p) => [p.kind, p.dur])).toEqual(
      Array.from({ length: 10 }, (_, k) => [
        ['set', 60],
        // The trailing rest is dropped: a session ends on its last set.
        ...(k < 9 ? [['rest', 30]] : []),
      ]).flat(),
    );
    expect(queue.filter((p) => p.kind === 'set').map((p) => p.set.setLabel)).toEqual(
      Array.from({ length: 10 }, (_, k) => `Round ${k + 1}`),
    );
    // Each rest between rounds moves on by itself, even with rest set to count up.
    const rests = queue.filter((p) => p.kind === 'rest');
    expect(rests).toHaveLength(9);
    expect(rests.every((p) => p.autoAdvance === true)).toBe(true);
  });

  it('times its warm-ups on the preset, with no "Get set", then its rounds', () => {
    const details = buildLiftDetails(workout, [{ ...row, warmUpPct: '0.4' }], maxes, [], [ROW_CLEAN_PRESS]);
    const settings = settingsWithoutLiftChange();
    const queue = buildTimerQueue(toTimerLiftPlans(details, 'lbs', [], null), settings);
    expect(queue.some((p) => p.kind === 'prep')).toBe(false);
    expect(queue.slice(0, 3).map((p) => [p.kind, p.set.setLabel])).toEqual([
      ['set', 'Warm-up 1'],
      ['rest', 'Warm-up 1'],
      ['set', 'Round 1'],
    ]);
    expect(queue[0]?.dur).toBe(settings.presets[settings.preset]?.warmupSet);
    expect(queue[0]?.dur).not.toBe(TIMING.workSeconds);
  });

  it('plans the same rounds wherever the complex is planned: the logger, the dashboard and the details page', () => {
    // A row whose working sets step down: the rounds still all take the first.
    const stepped = { ...row, wtDecrementPct: 0.1 };
    const planned = planComplex(stepped.lift, stepped, (lift) => maxes.find((m) => m.lift === lift)?.weight, [ROW_CLEAN_PRESS]);
    const [detail] = buildLiftDetails(workout, [stepped], maxes, [], [ROW_CLEAN_PRESS]);
    expect(planned?.plannedSets).toEqual(detail?.plannedSets);
    expect(new Set(planned?.plannedSets.map((s) => s.weight))).toEqual(new Set([65]));
  });

  it('wins over a per-lift override the lifter set for the complex', () => {
    const settings = settingsWithoutLiftChange();
    settings.overrides['Row, Clean, Press, Front Squat'] = { workSet: 20, restWork: 200, prep: 15 };
    const plans = toTimerLiftPlans(buildLiftDetails(workout, [row], maxes, [], [ROW_CLEAN_PRESS]), 'lbs', [], null);
    const queue = buildTimerQueue(plans, settings);
    expect(new Set(queue.map((p) => `${p.kind}:${p.dur}`))).toEqual(new Set(['set:60', 'rest:30']));
  });

  it('plans and times a complex without timing as before', () => {
    const untimed = { ...ROW_CLEAN_PRESS, interval: null };
    const [detail] = buildLiftDetails(workout, [row], maxes, [], [untimed]);
    expect(detail?.complex).not.toHaveProperty('interval');
    expect(detail?.plannedSets.map((s) => [s.setLabel, s.weight])).toEqual([
      ['Set 1', 65],
      ['Set 2', 65],
      ['Set 3', 65],
    ]);
    const [plan] = toTimerLiftPlans(detail ? [detail] : [], 'lbs', [], null);
    expect(plan).toBeDefined();
    expect(plan).not.toHaveProperty('durations');
    expect(plan).not.toHaveProperty('intervals');
  });

  it('reads a complex from an API before #1556, which sends no interval, as untimed', () => {
    const { interval: _interval, ...older } = ROW_CLEAN_PRESS;
    // The cast stands in for an older API's response, which the type no longer describes.
    const [detail] = buildLiftDetails(workout, [row], maxes, [], [older as BarbellComplexResponse]);
    expect(detail?.complex).not.toHaveProperty('interval');
    expect(detail?.plannedSets).toHaveLength(3);
  });
});

describe('intervalRounds', () => {
  it('leaves sets with no working set as they are', () => {
    const warmups = [{ type: 'warmup' as const, setLabel: 'Warm-up 1', weight: 45, reps: 5 }];
    expect(intervalRounds(warmups, TIMING)).toEqual(warmups);
    expect(intervalRounds([], TIMING)).toEqual([]);
  });
});

describe('describeInterval', () => {
  it('says the timing in words, with one round singular', () => {
    expect(describeInterval(TIMING)).toBe('60 s work, 30 s rest, up to 10 rounds');
    expect(describeInterval({ ...TIMING, rounds: 1 })).toBe('60 s work, 30 s rest, up to 1 round');
  });
});
