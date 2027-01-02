jest.mock('@/lib/api', () => ({
  fetchWorkout: jest.fn(),
  fetchProgramSpec: jest.fn(),
  fetchTrainingMaxes: jest.fn(),
  fetchCustomLifts: jest.fn(),
  fetchFocusPlan: jest.fn(),
  // The progression reads (#1249). `getUserSettings` is the real request-cached wrapper over
  // `fetchUserSettings`, so a test can fail the read where the API would.
  fetchUserSettings: jest.fn(),
  fetchAllLiftMetadata: jest.fn(),
  fetchLiftRecords: jest.fn(),
  fetchBarbellComplexes: jest.fn(),
  fetchLiftModificationsByLift: jest.fn(),
  fetchBodyWeights: jest.fn(),
}));

jest.mock('@/lib/preferences', () => ({
  getPreferredUnit: jest.fn().mockResolvedValue('lbs'),
}));

// The user's calendar day, as the browser's time-zone cookie would give it (#1072).
jest.mock('@/lib/userToday', () => ({
  getUserToday: jest.fn().mockResolvedValue('2026-10-30'),
}));

import {
  fetchAllLiftMetadata,
  fetchBarbellComplexes,
  fetchCustomLifts,
  fetchFocusPlan,
  fetchBodyWeights,
  fetchLiftModificationsByLift,
  fetchLiftRecords,
  fetchProgramSpec,
  fetchTrainingMaxes,
  fetchUserSettings,
  fetchWorkout,
} from '@/lib/api';
import { CUSTOM_LIFTS_TIMEOUT_MS } from '@lifting-logbook/view-models/timer';
import { loadProgressionPlans } from '@/lib/loadProgressionPlans';
import {
  FOCUS_PLAN_TIMEOUT_MS,
  LIFT_MODIFICATIONS_TIMEOUT_MS,
  loadComplexes,
  loadCustomLiftNames,
  loadFocusPlan,
  loadLiftModifications,
  loadWorkoutPlan,
  liftTitleName,
} from '@/lib/loadWorkoutPlan';
import { BODY_WEIGHT_UNKNOWN, UNKNOWN_COMPLEX, formatPlannedWeight, planLift } from '@lifting-logbook/view-models';
import { focusPlan } from '@lifting-logbook/view-models/test-support/focusPlanFixture';

const mockedWorkout = fetchWorkout as unknown as jest.Mock;
const mockedSpec = fetchProgramSpec as unknown as jest.Mock;
const mockedMaxes = fetchTrainingMaxes as unknown as jest.Mock;
const mockedCustomLifts = fetchCustomLifts as unknown as jest.Mock;
const mockedFocusPlan = fetchFocusPlan as unknown as jest.Mock;
const mockedUserSettings = fetchUserSettings as unknown as jest.Mock;
const mockedLiftMetadata = fetchAllLiftMetadata as unknown as jest.Mock;
const mockedLiftRecords = fetchLiftRecords as unknown as jest.Mock;
const mockedComplexes = fetchBarbellComplexes as unknown as jest.Mock;
const mockedBodyWeight = fetchBodyWeights as unknown as jest.Mock;

// Each row names its type, as every built-in preset's does, so a lift plans by its row and nothing
// reads the progression settings unless a test clears it (#1249).
function spec(lift: string, activation = '') {
  return {
    week: 1,
    lift,
    order: 1,
    offset: 0,
    increment: 5,
    sets: 3,
    reps: 5,
    amrap: false,
    warmUpPct: '40,50,60',
    wtDecrementPct: 0,
    activation,
    progression: 'amrap_gated' as const,
  };
}

/** A future-dated, unlogged workout — the state in which the timer is offered. */
function seedWorkout(lifts: string[], activation: Record<string, string> = {}, date = '2999-01-01') {
  mockedWorkout.mockResolvedValue({
    program: '5-3-1',
    macrocycleNum: 1,
    workoutNum: 1,
    week: 1,
    date,
    skipped: false,
    lifts: lifts.map((lift) => ({ lift, sets: [], planned: true })),
  });
  mockedSpec.mockResolvedValue(lifts.map((lift) => spec(lift, activation[lift] ?? '')));
  mockedMaxes.mockResolvedValue(lifts.map((lift) => ({ lift, weight: 200 })));
}

beforeEach(() => {
  jest.clearAllMocks();
  mockedCustomLifts.mockResolvedValue([]);
  mockedUserSettings.mockResolvedValue({ defaultProgression: null, defaultWeightIncrement: null });
  mockedLiftMetadata.mockResolvedValue([]);
  mockedLiftRecords.mockResolvedValue([]);
  mockedBodyWeight.mockResolvedValue([]);
});

describe('loadWorkoutPlan', () => {
  it('returns null for a workout the API does not have', async () => {
    mockedWorkout.mockResolvedValue(null);
    mockedSpec.mockResolvedValue([]);
    mockedMaxes.mockResolvedValue([]);

    await expect(loadWorkoutPlan('5-3-1', 99, 'WorkoutDetailPage')).resolves.toBeNull();
  });

  it('judges missed against the user’s calendar day, not the server’s', async () => {
    // A workout on the user's today is still upcoming, even once UTC has moved on (#1072).
    seedWorkout(['Squat'], {}, '2026-10-30');
    expect((await loadWorkoutPlan('5-3-1', 1, 'WorkoutDetailPage'))?.status).toBe('upcoming');

    seedWorkout(['Squat'], {}, '2026-10-29');
    expect((await loadWorkoutPlan('5-3-1', 1, 'WorkoutDetailPage'))?.status).toBe('missed');
  });

  it('builds one detail per lift in order, keeping a lift the spec does not plan as an empty entry', async () => {
    // Squat is on the workout but has no spec row this week (an ad-hoc lift, or
    // an override the spec knows nothing about), so it plans no sets; a missing
    // training max, by contrast, still plans sets — at weight 0 — which is what
    // the page's "set a training max" prompt keys off.
    seedWorkout(['Squat', 'Cable Curls']);
    mockedSpec.mockResolvedValue([spec('Cable Curls')]);
    mockedMaxes.mockResolvedValue([{ lift: 'Cable Curls', weight: 60 }]);

    const plan = await loadWorkoutPlan('5-3-1', 1, 'WorkoutDetailPage');
    if (!plan) throw new Error('expected a plan');

    expect(plan.status).toBe('upcoming');
    expect(plan.liftDetails.map((d) => [d.lift, d.tm, d.plannedSets.length])).toEqual([
      ['Squat', 0, 0],
      ['Cable Curls', 60, 6],
    ]);
    expect(plan.liftDetails[1]).toMatchObject({ warmUpCount: 3, workCount: 3 });
    // Index-aligned with the details: the empty entry stays to hold its position.
    expect((await plan.timerLifts(null)).map((l) => [l.lift, l.sets.length])).toEqual([
      ['Squat', 0],
      ['Cable Curls', 6],
    ]);
  });

  it('still plans a lift with a spec row but no training max, at weight 0', async () => {
    // The sibling of the case above, and the reason that one seeds a missing
    // *spec row* rather than a missing max: the two are not interchangeable.
    // A lift the spec does not plan contributes no sets; a lift with no training
    // max still gets every set, priced at 0 — which is what the detail page's
    // "set a training max" prompt keys off. Asserting the weights, not just the
    // count, is what separates this from the empty-plan case.
    seedWorkout(['Squat']);
    mockedMaxes.mockResolvedValue([]);

    const plan = await loadWorkoutPlan('5-3-1', 1, 'WorkoutDetailPage');
    if (!plan) throw new Error('expected a plan');

    const [squat] = plan.liftDetails;
    expect(squat).toMatchObject({ lift: 'Squat', tm: 0, warmUpCount: 3, workCount: 3 });
    expect(squat?.plannedSets.map((set) => set.weight)).toEqual([0, 0, 0, 0, 0, 0]);
  });

  it('plans a week-2+ workout through the block week at its own day (issue #1014)', async () => {
    // The detail page plans through this loader. The spec endpoint serves only
    // the stored block (every row week 1 here), so before #1014 a week-2
    // workout found no rows and the page planned no sets. Squat
    // also trains on day 2 with five sets, so the plan must come from this
    // workout's own day (offset 0, three sets), not just any Squat row.
    mockedWorkout.mockResolvedValue({
      program: 'leangains',
      macrocycleNum: 1,
      workoutNum: 4,
      week: 2,
      offset: 0,
      date: '2999-01-01',
      skipped: false,
      lifts: [{ lift: 'Squat', sets: [], planned: true }],
    });
    mockedSpec.mockResolvedValue([{ ...spec('Squat'), offset: 2, sets: 5 }, spec('Squat')]);
    mockedMaxes.mockResolvedValue([{ lift: 'Squat', weight: 200 }]);

    const plan = await loadWorkoutPlan('leangains', 4, 'WorkoutDetailPage');
    if (!plan) throw new Error('expected a plan');

    expect(plan.liftDetails.map((d) => [d.lift, d.warmUpCount, d.workCount])).toEqual([['Squat', 3, 3]]);
    expect((await plan.timerLifts(null)).map((l) => [l.lift, l.sets.length])).toEqual([['Squat', 6]]);
  });

  it('narrows the activation column once, keeping a movement and dropping a legacy marker', async () => {
    seedWorkout(['Squat', 'Bench Press'], { Squat: 'Hip Airplane', 'Bench Press': 'compound' });

    const plan = await loadWorkoutPlan('5-3-1', 1, 'WorkoutDetailPage');
    if (!plan) throw new Error('expected a plan');

    expect(plan.liftDetails.map((d) => d.activationMovement)).toEqual(['Hip Airplane', undefined]);
    expect((await plan.timerLifts(null)).map((l) => l.activation)).toEqual(['Hip Airplane', undefined]);
  });

  it('shows a sheet abbreviation the catalog knows by its catalog name, on the details page and the timer (#3066)', async () => {
    // spec: rule-328
    seedWorkout(['Squat', 'Bench Press'], { Squat: 'S. Pulldown', 'Bench Press': 'Band Flye' });

    const plan = await loadWorkoutPlan('5-3-1', 1, 'WorkoutDetailPage');
    if (!plan) throw new Error('expected a plan');

    expect(plan.liftDetails.map((d) => d.activationMovement)).toEqual(['Straight-Arm Pulldown', 'Band Flye']);
    expect((await plan.timerLifts(null)).map((l) => l.activation)).toEqual(['Straight-Arm Pulldown', 'Band Flye']);
  });

  it('classifies built-ins from the catalog and the user’s own lifts from the fetched list', async () => {
    seedWorkout(['Squat', 'Cable Curls', 'Sissy Squat']);
    mockedCustomLifts.mockResolvedValue([{ name: 'Sissy Squat', classification: 'accessory' }]);

    const plan = await loadWorkoutPlan('5-3-1', 1, 'WorkoutDetailPage');
    if (!plan) throw new Error('expected a plan');

    expect((await plan.timerLifts(null)).map((l) => [l.lift, l.classification])).toEqual([
      ['Squat', 'compound'],
      ['Cable Curls', 'accessory'],
      ['Sissy Squat', 'accessory'],
    ]);
  });

  it('still classifies built-ins, and says so, when the custom-lift fetch fails', async () => {
    const errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    seedWorkout(['Squat', 'Cable Curls', 'Sissy Squat']);
    mockedCustomLifts.mockRejectedValue(new Error('API down'));

    const plan = await loadWorkoutPlan('5-3-1', 1, 'WorkoutDetailPage');
    if (!plan) throw new Error('expected a plan');

    // Paired with the success path above: a loader that stopped classifying
    // entirely would also "render", so assert the data, not just the resolve.
    // The honest cost of the fallback is the last row: the custom lift goes
    // unclassified and falls through to the preset — still in the session,
    // never dropped.
    expect((await plan.timerLifts(null)).map((l) => [l.lift, l.classification])).toEqual([
      ['Squat', 'compound'],
      ['Cable Curls', 'accessory'],
      ['Sissy Squat', undefined],
    ]);
    expect(errSpy).toHaveBeenCalledWith(
      '[WorkoutDetailPage] custom lifts fetch failed, classifying built-ins only and showing custom lifts by id',
      expect.any(Error),
    );
    errSpy.mockRestore();
  });

  it('gives up on a slow custom-lift fetch after the budget, distinctly from a failed one', async () => {
    jest.useFakeTimers();
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      seedWorkout(['Squat']);
      mockedCustomLifts.mockReturnValue(new Promise(() => undefined)); // never settles

      const plan = await loadWorkoutPlan('5-3-1', 1, 'WorkoutDetailPage');
      if (!plan) throw new Error('expected a plan');

      const lifts = plan.timerLifts(null);
      jest.advanceTimersByTime(CUSTOM_LIFTS_TIMEOUT_MS + 1);

      expect((await lifts).map((l) => [l.lift, l.classification])).toEqual([['Squat', 'compound']]);
      expect(warnSpy).toHaveBeenCalledWith(
        '[WorkoutDetailPage] custom lifts fetch slow, classifying built-ins only and showing custom lifts by id',
      );
      expect(errSpy).not.toHaveBeenCalled();
    } finally {
      warnSpy.mockRestore();
      errSpy.mockRestore();
      jest.useRealTimers();
    }
  });

  it('resolves the plan without waiting for the custom-lift fetch; only timerLifts() waits', async () => {
    // The detail page mounts the timer only for a timeable workout — most views
    // are of completed ones — so the optional enrichment must not sit on the
    // page's critical path. The fetch is started up front but awaited on demand.
    jest.useFakeTimers();
    try {
      seedWorkout(['Squat']);
      let settle: (lifts: { name: string; classification: 'accessory' }[]) => void = () => undefined;
      mockedCustomLifts.mockReturnValue(new Promise((resolve) => { settle = resolve; }));

      const plan = await loadWorkoutPlan('5-3-1', 1, 'WorkoutDetailPage');
      expect(plan).not.toBeNull();
      expect(mockedCustomLifts).toHaveBeenCalledTimes(1);

      settle([]);
      const lifts = await plan?.timerLifts(null);
      expect(lifts?.map((l) => l.lift)).toEqual(['Squat']);
    } finally {
      jest.useRealTimers();
    }
  });

  it('queues the focus plan it is handed with the planned lifts (#1060)', async () => {
    seedWorkout(['Squat']);
    mockedCustomLifts.mockResolvedValue([]);

    const plan = await loadWorkoutPlan('5-3-1', 1, 'WorkoutDetailPage');
    // Handed in flight, as the pages do, so it and the custom-lift budget run side by side.
    const lifts = await plan?.timerLifts(Promise.resolve(focusPlan()));

    expect(lifts?.map((l) => [l.lift, l.durations])).toEqual([
      ['Squat', undefined],
      ['Lateral Raise', { prep: 10, workSet: 45, restWork: 60 }],
      ['Face Pull', { prep: 10, workSet: 45, restWork: 60 }],
    ]);
  });
});

// The detail page and the timer plan each lift by its progression type, as the logger does (#1249).
describe('loadWorkoutPlan — the plan follows the lift’s progression type (#1249)', () => {
  const work = (sets: readonly { type: string; reps: number; weight: number }[] | undefined) =>
    sets?.filter((s) => s.type === 'work').map((s) => `${s.reps}@${s.weight}`);

  it('plans the Cable Curl double at 3×8 after the bump, the same plan the logger gives', async () => {
    // Range 8–12 at 30: 12,12,12 moved the max to 32.5 on that session's date, so the next plan
    // drops to the bottom of the range at the new max.
    seedWorkout(['Cable Curl']);
    const row = { ...spec('Cable Curl'), sets: 3, reps: 12, repsLow: 8, progression: 'double' as const, increment: 2.5, warmUpPct: '' };
    mockedSpec.mockResolvedValue([row]);
    const maxes = [{ lift: 'Cable Curl', weight: 32.5, dateUpdated: '2026-01-05T00:00:00.000Z' }];
    mockedMaxes.mockResolvedValue(maxes);
    // The workout carries the lift's last session, workout 4's (#1252).
    const lastSession = { date: '2026-01-05', reps: [12, 12, 12] };
    mockedWorkout.mockResolvedValue({
      program: '5-3-1',
      macrocycleNum: 1,
      workoutNum: 1,
      week: 1,
      date: '2999-01-01',
      skipped: false,
      lifts: [{ lift: 'Cable Curl', sets: [], planned: true, lastSession }],
    });

    const plan = await loadWorkoutPlan('5-3-1', 1, 'WorkoutDetailPage');
    if (!plan) throw new Error('expected a plan');

    const [curl] = plan.liftDetails;
    expect(work(curl?.plannedSets)).toEqual(['8@32.5', '8@32.5', '8@32.5']);
    // The logger's plan for the same lift: its progression, through the same `planLift`.
    const [loggerProgression] = await loadProgressionPlans(plan.workout, [row], maxes, 'WorkoutLoggingPage');
    expect(loggerProgression?.lastSession).toEqual(lastSession);
    expect(curl?.plannedSets).toEqual(planLift(row, 32.5, { progression: loggerProgression }));
    // And the timer counts down the same sets.
    expect((await plan.timerLifts(null))[0]?.sets.map((s) => s.spec)).toEqual(['32.5 lbs × 8', '32.5 lbs × 8', '32.5 lbs × 8']);
    // Nothing reads the macrocycle's records for it.
    expect(mockedLiftRecords).not.toHaveBeenCalled();
  });

  // The owner's OH Press-HV slot (#1141, #1526): 3×12 at 85% of a 103.75 max is 87.5 at 2.5 lb.
  it('plans a row with a load percentage the same way on the page, in the logger and in the timer', async () => {
    seedWorkout(['Overhead Press']);
    const row = { ...spec('Overhead Press'), reps: 12, increment: 2.5, warmUpPct: '', loadPct: 0.85 };
    mockedSpec.mockResolvedValue([row]);
    const maxes = [{ lift: 'Overhead Press', weight: 103.75, dateUpdated: '2026-01-05T00:00:00.000Z' }];
    mockedMaxes.mockResolvedValue(maxes);

    const plan = await loadWorkoutPlan('5-3-1', 1, 'WorkoutDetailPage');
    if (!plan) throw new Error('expected a plan');

    const [press] = plan.liftDetails;
    expect(press?.tm).toBe(103.75);
    expect(work(press?.plannedSets)).toEqual(['12@87.5', '12@87.5', '12@87.5']);
    // The logger plans the row through the same `planLift`, from its progression read.
    const [loggerProgression] = await loadProgressionPlans(plan.workout, [row], maxes, 'WorkoutLoggingPage');
    expect(planLift(row, 103.75, { progression: loggerProgression })).toEqual(press?.plannedSets);
    // And the timer counts down the same weights.
    expect((await plan.timerLifts(null))[0]?.sets.map((s) => s.spec)).toEqual([
      '87.5 lbs × 12',
      '87.5 lbs × 12',
      '87.5 lbs × 12',
    ]);
  });

  it('plans an off-program linear lift at its repsHigh, on the page and in the timer', async () => {
    seedWorkout(['Hammer Curl']);
    mockedSpec.mockResolvedValue([]);
    mockedLiftMetadata.mockResolvedValue([
      { lift: 'Hammer Curl', progression: 'linear', progressionIncrement: 2.5, repsLow: null, repsHigh: 10 },
    ]);

    const plan = await loadWorkoutPlan('5-3-1', 1, 'WorkoutDetailPage');
    if (!plan) throw new Error('expected a plan');

    expect(work(plan.liftDetails[0]?.plannedSets)).toEqual(['10@200', '10@200', '10@200']);
    // Before #1249 a lift with no row planned nothing here, so the timer had no sets to count.
    const [hammer] = await plan.timerLifts(null);
    expect(hammer?.lift).toBe('Hammer Curl');
    expect(hammer?.sets).toHaveLength(3);
  });

  it('plans by the row, and says why under its own name, when the settings read fails', async () => {
    const errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    seedWorkout(['Squat']);
    // The row names no type, so the plan needs the lifter's settings.
    const row = { ...spec('Squat'), progression: undefined };
    mockedSpec.mockResolvedValue([row]);
    mockedUserSettings.mockRejectedValue(new Error('boom'));

    const plan = await loadWorkoutPlan('5-3-1', 1, 'WorkoutDetailPage');

    expect(plan?.liftDetails[0]?.plannedSets).toEqual(planLift(row, 200));
    expect(plan?.liftDetails[0]).toMatchObject({ warmUpCount: 3, workCount: 3 });
    expect(errSpy).toHaveBeenCalledWith(
      '[WorkoutDetailPage] progression settings read failed, planning each lift by its row and the catalog',
      expect.any(Error),
    );
    errSpy.mockRestore();
  });

  it('waits no longer than the custom-lift budget for a row with no type, and reads custom lifts once', async () => {
    // The progression read shares the timer's bounded custom-lift read, so a slow `/lifts/custom`
    // holds the page for the budget at most, not the api-client's 30 s, and is requested once.
    jest.useFakeTimers();
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      seedWorkout(['Squat']);
      const row = { ...spec('Squat'), progression: undefined };
      mockedSpec.mockResolvedValue([row]);
      mockedCustomLifts.mockReturnValue(new Promise(() => undefined)); // never settles

      const loading = loadWorkoutPlan('5-3-1', 1, 'WorkoutDetailPage');
      // The budget arms in the same tick the settings read starts.
      for (let i = 0; i < 100 && mockedUserSettings.mock.calls.length === 0; i++) await Promise.resolve();
      jest.advanceTimersByTime(CUSTOM_LIFTS_TIMEOUT_MS + 1);
      const plan = await loading;

      expect(plan?.liftDetails[0]?.plannedSets).toEqual(planLift(row, 200));
      expect(warnSpy).toHaveBeenCalledWith('[WorkoutDetailPage] custom lifts fetch slow, classifying built-ins only and showing custom lifts by id');
      expect((await plan?.timerLifts(null))?.map((l) => l.lift)).toEqual(['Squat']);
      expect(mockedCustomLifts).toHaveBeenCalledTimes(1);
    } finally {
      warnSpy.mockRestore();
      jest.useRealTimers();
    }
  });
});

describe('loadFocusPlan (#1060)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('returns the day’s focus plan, asked for the user’s calendar day and the workout’s own date', async () => {
    const plan = focusPlan();
    mockedFocusPlan.mockResolvedValueOnce(plan);

    // A back-dated workout: its sets count in a wave week by its own date, not today's (#2581).
    await expect(loadFocusPlan('5-3-1', 1, 'WorkoutLoggingPage', '2026-10-27')).resolves.toEqual({ plan, failed: false });
    expect(mockedFocusPlan).toHaveBeenCalledWith('5-3-1', 1, '2026-10-30', { date: '2026-10-27' });
  });

  it('reads a plan with no active focus block as none', async () => {
    mockedFocusPlan.mockResolvedValueOnce(focusPlan({ groups: [] }));

    await expect(loadFocusPlan('5-3-1', 1, 'WorkoutDetailPage', '2026-10-30')).resolves.toEqual({ plan: null, failed: false });
  });

  it('degrades to no focus work, logged against its caller, when the fetch fails', async () => {
    const errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    mockedFocusPlan.mockRejectedValueOnce(new Error('API down'));

    await expect(loadFocusPlan('5-3-1', 1, 'WorkoutLoggingPage', '2026-10-30')).resolves.toEqual({ plan: null, failed: true });
    expect(errSpy).toHaveBeenCalledWith(
      '[WorkoutLoggingPage] focus plan fetch failed, showing planned lifts only',
      expect.any(Error),
    );
    errSpy.mockRestore();
  });

  it('degrades to no focus work when the plan uses a placement or progression this build doesn’t know', async () => {
    // The API ships first; rendering this plan would throw in `workoutOrder`.
    const errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const plan = focusPlan();
    mockedFocusPlan.mockResolvedValueOnce({ ...plan, dayState: { ...plan.dayState, placement: 'sideways' } });

    await expect(loadFocusPlan('5-3-1', 1, 'WorkoutLoggingPage', '2026-10-30')).resolves.toEqual({ plan: null, failed: true });
    expect(errSpy).toHaveBeenCalledWith(
      '[WorkoutLoggingPage] focus plan has a placement or progression this build doesn’t know, showing planned lifts only',
    );
    errSpy.mockRestore();
  });

  it('stops waiting for a slow focus plan after its budget', async () => {
    jest.useFakeTimers();
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      mockedFocusPlan.mockReturnValueOnce(new Promise(() => undefined));

      const loaded = loadFocusPlan('5-3-1', 1, 'WorkoutLoggingPage', '2026-10-30');
      await jest.advanceTimersByTimeAsync(FOCUS_PLAN_TIMEOUT_MS);

      await expect(loaded).resolves.toEqual({ plan: null, failed: true });
      expect(warnSpy).toHaveBeenCalledWith('[WorkoutLoggingPage] focus plan fetch slow, showing planned lifts only');
    } finally {
      warnSpy.mockRestore();
      jest.useRealTimers();
    }
  });
});

describe('loadLiftModifications (#2484)', () => {
  const read = jest.mocked(fetchLiftModificationsByLift);
  beforeEach(() => read.mockReset());

  it('reads each lift once and leaves complexes out', async () => {
    read.mockResolvedValue({ Squat: [] });

    await expect(loadLiftModifications(['Squat', 'complex:c-bear', 'Squat'])).resolves.toEqual({ Squat: [] });
    expect(read).toHaveBeenCalledWith(['Squat']);
  });

  it('makes no request for a workout of complexes only', async () => {
    await expect(loadLiftModifications(['complex:c-bear'])).resolves.toEqual({});
    expect(read).not.toHaveBeenCalled();
  });

  it('is null, and says so, when the read fails', async () => {
    const errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    read.mockRejectedValue(new Error('boom'));

    await expect(loadLiftModifications(['Squat'])).resolves.toBeNull();
    expect(errSpy).toHaveBeenCalledWith(expect.stringContaining('modifications fetch failed'), expect.any(Error));
    errSpy.mockRestore();
  });

  it('is null once the read runs past its budget', async () => {
    jest.useFakeTimers();
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    read.mockReturnValue(new Promise(() => undefined));
    try {
      const loaded = loadLiftModifications(['Squat']);
      await jest.advanceTimersByTimeAsync(LIFT_MODIFICATIONS_TIMEOUT_MS);
      await expect(loaded).resolves.toBeNull();
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('modifications fetch slow'));
    } finally {
      warnSpy.mockRestore();
      jest.useRealTimers();
    }
  });
});

describe('loadComplexes / a complex slot (#1495)', () => {
  const BEAR = {
    id: 'c-bear',
    name: 'Bear',
    components: [
      { lift: 'Squat', reps: 5, name: 'Squat' },
      { lift: 'Bench Press', reps: 5, name: 'Bench Press' },
    ],
    createdAt: '2026-11-27T00:00:00.000Z',
  };

  it('makes no request when no slot names a complex', async () => {
    await expect(
      loadComplexes([{ lift: 'Squat' }], 'WorkoutDetailPage'),
    ).resolves.toEqual([]);
    expect(mockedComplexes).not.toHaveBeenCalled();
  });

  it('plans a complex slot from the fetched complexes', async () => {
    seedWorkout(['complex:c-bear']);
    mockedMaxes.mockResolvedValue([
      { lift: 'Squat', weight: 300 },
      { lift: 'Bench Press', weight: 200 },
    ]);
    mockedComplexes.mockResolvedValue([BEAR]);

    const plan = await loadWorkoutPlan('5-3-1', 1, 'WorkoutDetailPage');

    expect(mockedComplexes).toHaveBeenCalledTimes(1);
    expect(plan?.liftDetails[0]?.complex).toMatchObject({ name: 'Bear', limitingLift: 'Bench Press' });
    expect(plan?.liftDetails[0]?.tm).toBe(200);
  });

  it('reads the complexes alongside the progression settings, not after them', async () => {
    seedWorkout(['Squat', 'complex:c-bear']);
    mockedSpec.mockResolvedValue([{ ...spec('Squat'), progression: undefined }, spec('complex:c-bear')]);
    let releaseSettings: (value: unknown) => void = () => undefined;
    mockedUserSettings.mockReturnValue(new Promise((resolve) => (releaseSettings = resolve)));
    mockedComplexes.mockResolvedValue([BEAR]);

    const loading = loadWorkoutPlan('5-3-1', 1, 'WorkoutDetailPage');
    for (let i = 0; i < 100 && mockedUserSettings.mock.calls.length === 0; i++) await Promise.resolve();
    expect(mockedUserSettings).toHaveBeenCalled();
    // The settings read is still pending, and the complexes are already requested.
    expect(mockedComplexes).toHaveBeenCalledTimes(1);

    releaseSettings({ defaultProgression: null, defaultWeightIncrement: null });
    await expect(loading).resolves.toBeTruthy();
  });

  it('logs a failed read and leaves the complex slot unplanned as unknown', async () => {
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      seedWorkout(['complex:c-bear']);
      mockedComplexes.mockRejectedValue(new Error('boom'));

      const plan = await loadWorkoutPlan('5-3-1', 1, 'WorkoutDetailPage');

      expect(errorSpy).toHaveBeenCalledWith(
        '[WorkoutDetailPage] complexes fetch failed, leaving complex slots unplanned',
        expect.any(Error),
      );
      expect(plan?.liftDetails[0]?.complex?.name).toBe(UNKNOWN_COMPLEX);
      expect(plan?.liftDetails[0]?.plannedSets).toEqual([]);
    } finally {
      errorSpy.mockRestore();
    }
  });
});

describe('liftTitleName (#2523)', () => {
  it('names a catalog lift stored by its id from the catalog, with no request', async () => {
    await expect(liftTitleName('back-squat')).resolves.toBe('Back Squat');
    expect(mockedCustomLifts).not.toHaveBeenCalled();
  });

  it('names a custom lift by the name the lifter gave it', async () => {
    mockedCustomLifts.mockResolvedValue([{ id: 'custom-lift-zc', name: 'Zercher Carry', bodyweight: false }]);
    await expect(liftTitleName('custom-lift-zc')).resolves.toBe('Zercher Carry');
  });

  it('shows a custom lift by its id when its name could not be read', async () => {
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      mockedCustomLifts.mockRejectedValue(new Error('boom'));
      await expect(liftTitleName('custom-lift-zc')).resolves.toBe('custom-lift-zc');
      expect(errorSpy).toHaveBeenCalledWith('[PageTitle] custom lifts fetch failed, showing custom lifts by id', expect.any(Error));
    } finally {
      errorSpy.mockRestore();
    }
  });
});

describe('loadCustomLiftNames (#1807)', () => {
  it('makes no request for catalog spellings and complex slots, which no custom lift’s id can be', async () => {
    // `Lateral Raise` is a catalog name a custom lift may share (`lookupLift` doesn't reserve it),
    // but it is still not a custom lift's id.
    await expect(
      loadCustomLiftNames(['Back Squat', 'barbell-row', 'Lateral Raise', 'complex:c-bear'], 'ManageLiftsPage'),
    ).resolves.toEqual([]);
    expect(mockedCustomLifts).not.toHaveBeenCalled();
  });

  it('returns each custom lift’s id and name, and nothing else', async () => {
    mockedCustomLifts.mockResolvedValue([{ id: 'custom-lift-zc', name: 'Zercher Carry', bodyweight: false }]);

    await expect(loadCustomLiftNames(['Squat', 'custom-lift-zc'], 'ManageLiftsPage')).resolves.toEqual([
      { id: 'custom-lift-zc', name: 'Zercher Carry' },
    ]);
  });

  it('logs a failed read and returns none', async () => {
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      mockedCustomLifts.mockRejectedValue(new Error('boom'));

      await expect(loadCustomLiftNames(['custom-lift-zc'], 'EditLiftPage')).resolves.toEqual([]);
      expect(errorSpy).toHaveBeenCalledWith('[EditLiftPage] custom lifts fetch failed, showing custom lifts by id', expect.any(Error));
    } finally {
      errorSpy.mockRestore();
    }
  });

  it('warns and returns none when the read outlasts its budget', async () => {
    jest.useFakeTimers();
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      mockedCustomLifts.mockReturnValue(new Promise(() => undefined));

      const loading = loadCustomLiftNames(['custom-lift-zc'], 'ManageLiftsPage');
      await jest.advanceTimersByTimeAsync(CUSTOM_LIFTS_TIMEOUT_MS);

      await expect(loading).resolves.toEqual([]);
      expect(warnSpy).toHaveBeenCalledWith('[ManageLiftsPage] custom lifts fetch slow, showing custom lifts by id');
    } finally {
      warnSpy.mockRestore();
      jest.useRealTimers();
    }
  });
});

describe('loadWorkoutPlan — a bodyweight lift shows added weight, as the logger does (#1326)', () => {
  const DAY = '2026-10-30';

  // Weighted Pull-ups at a 225 max: 180 body weight plus 45 added.
  function seedPullUps() {
    seedWorkout(['Weighted Pull-ups', 'Squat'], {}, DAY);
    mockedMaxes.mockResolvedValue([
      { lift: 'Weighted Pull-ups', weight: 225 },
      { lift: 'Squat', weight: 225 },
    ]);
  }
  type SetOf = { plannedSets: { type: 'warmup' | 'work'; weight: number }[] };
  const firstOfType = (d: SetOf, type: 'warmup' | 'work') => {
    const set = d.plannedSets.find((s) => s.type === type);
    if (!set) throw new Error(`expected a ${type} set`);
    return set;
  };
  const lastWork = (d: SetOf) => firstOfType(d, 'work');

  it('shows "+45" on the page and in the timer for a 225 max at a 180 body weight', async () => {
    seedPullUps();
    mockedBodyWeight.mockResolvedValue([{ date: DAY, weight: 180, unit: 'lbs' }]);

    const plan = await loadWorkoutPlan('5-3-1', 1, 'WorkoutDetailPage');
    if (!plan) throw new Error('expected a plan');
    const pullUps = plan.liftDetails[0];
    const squat = plan.liftDetails[1];
    if (!pullUps || !squat) throw new Error('expected two lifts');

    expect(formatPlannedWeight(lastWork(pullUps), pullUps, 'lbs')).toBe('+45 lbs');
    // A lift without a bodyweight component keeps its plain load.
    expect(formatPlannedWeight(lastWork(squat), squat, 'lbs')).toBe('225 lbs');
    const timer = await plan.timerLifts(null);
    expect(timer[0]?.sets.find((s) => s.type === 'work')?.spec).toBe('+45 lbs × 5');
    expect(timer[1]?.sets.find((s) => s.type === 'work')?.spec).toBe('225 lbs × 5');
  });

  it('shows "BW" for a warm-up at or under body weight', async () => {
    seedPullUps();
    // Warm-ups at 40-60% of a 225 max are 90-135, all under the 180 body weight.
    mockedSpec.mockResolvedValue([
      { ...spec('Weighted Pull-ups'), warmUpPct: '0.4,0.5,0.6' },
      spec('Squat'),
    ]);
    mockedBodyWeight.mockResolvedValue([{ date: DAY, weight: 180, unit: 'lbs' }]);

    const plan = await loadWorkoutPlan('5-3-1', 1, 'WorkoutDetailPage');
    const pullUps = plan?.liftDetails[0];
    if (!pullUps) throw new Error('expected a plan');
    const warmUp = firstOfType(pullUps, 'warmup');

    expect(warmUp.weight).toBeLessThanOrEqual(180);
    expect(formatPlannedWeight(warmUp, pullUps, 'lbs')).toBe('BW');
  });

  it("follows a same-named custom lift's own flag over a built-in alias, as the logger does", async () => {
    seedPullUps();
    mockedBodyWeight.mockResolvedValue([{ date: DAY, weight: 180, unit: 'lbs' }]);
    mockedCustomLifts.mockResolvedValue([{ name: 'Weighted Pull-ups', isBodyweightComponent: false }]);

    const plan = await loadWorkoutPlan('5-3-1', 1, 'WorkoutDetailPage');
    const pullUps = plan?.liftDetails[0];
    if (!pullUps) throw new Error('expected a plan');

    expect(pullUps.bodyweight).toBeUndefined();
    expect(formatPlannedWeight(lastWork(pullUps), pullUps, 'lbs')).toBe('225 lbs');
  });

  it('says the body weight is not logged, not a total load, when the day has none', async () => {
    seedPullUps();
    // Weigh-ins on other days, later ones included, are not this workout's.
    mockedBodyWeight.mockResolvedValue([]);

    const plan = await loadWorkoutPlan('5-3-1', 1, 'WorkoutDetailPage');
    if (!plan) throw new Error('expected a plan');

    expect((await plan.timerLifts(null))[0]?.sets.find((s) => s.type === 'work')?.spec).toBe(
      `${BODY_WEIGHT_UNKNOWN} × 5`,
    );
  });

  // "Latest" is the latest date, so a past workout's weigh-in is never the latest once a later
  // one exists. Reading the workout's own date finds it (#1627 review).
  it("reads the weigh-in for the workout's own date", async () => {
    seedPullUps();
    mockedBodyWeight.mockResolvedValue([{ date: DAY, weight: 180, unit: 'lbs' }]);

    await loadWorkoutPlan('5-3-1', 1, 'WorkoutDetailPage');

    expect(mockedBodyWeight).toHaveBeenCalledWith({ from: DAY, to: DAY });
  });

  it('reads it for the day an unlogged workout was moved to (#2456)', async () => {
    seedPullUps();
    mockedWorkout.mockResolvedValue({ ...(await mockedWorkout()), overrideDate: '2999-01-05' });

    await loadWorkoutPlan('5-3-1', 1, 'WorkoutDetailPage');

    expect(mockedBodyWeight).toHaveBeenCalledWith({ from: '2999-01-05', to: '2999-01-05' });
  });

  it('logs a failed body-weight read and shows the same fallback', async () => {
    seedPullUps();
    mockedBodyWeight.mockRejectedValue(new Error('boom'));
    const error = jest.spyOn(console, 'error').mockImplementation(() => undefined);

    const plan = await loadWorkoutPlan('5-3-1', 1, 'WorkoutDetailPage');
    const pullUps = plan?.liftDetails[0];
    if (!pullUps) throw new Error('expected a plan');

    expect(formatPlannedWeight(lastWork(pullUps), pullUps, 'lbs')).toBe(BODY_WEIGHT_UNKNOWN);
    expect(error).toHaveBeenCalledWith(expect.stringContaining('[WorkoutDetailPage] body weight fetch failed'), expect.any(Error));
    error.mockRestore();
  });
});
