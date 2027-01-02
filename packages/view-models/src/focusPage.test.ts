import type { LiftingProgramSpecResponse, MacrocycleDashboardResponse } from '@lifting-logbook/types';
import {
  detectedOverlap,
  editVersion,
  focusAreaKey,
  focusEditChange,
  focusPeriodName,
  focusProgramContext,
  focusSaveFailureMessage,
  focusWeekDays,
  focusWeekKey,
  FocusSaveFailures,
  type FocusChange,
  focusTargetGroups,
  focusWeekRows,
  overlapHint,
  poolChange,
  settingsChangedLift,
  weekGuideLine,
} from './focusPage';
import { focusBlock, focusPlan, planGroup, planItem, poolEntry } from './focusPlanFixture.test-support';

const spec = (overrides: Partial<LiftingProgramSpecResponse>): LiftingProgramSpecResponse => ({
  week: 1,
  lift: 'Squat',
  order: 1,
  offset: 0,
  increment: 5,
  sets: 3,
  reps: 5,
  amrap: false,
  warmUpPct: '0.4,0.5,0.6',
  wtDecrementPct: 0,
  activation: '',
  ...overrides,
});

function dashboard(overrides: Partial<MacrocycleDashboardResponse> = {}): MacrocycleDashboardResponse {
  return {
    program: 'custom',
    macrocycleNum: 3,
    macrocycleStartDate: '2026-10-05',
    weeks: [],
    currentWeekType: 'training',
    dateOverrides: {},
    loggedDates: {},
    skippedWorkoutNums: [],
    completedWorkoutNums: [],
    liftOverrides: {},
    loggedSetCounts: [],
    ...overrides,
  };
}

describe('focusProgramContext (#3377)', () => {
  const programSpecs = [
    spec({ lift: 'Squat', offset: 0 }),
    spec({ lift: 'lift-uuid', offset: 0, order: 2 }),
    spec({ lift: 'complex:c1', offset: 2, increment: 2.5 }),
    spec({ lift: 'Squat', offset: 2 }),
  ];
  const customLifts = [{ id: 'lift-uuid', name: 'Zercher Squat' }];

  it('names the program’s lifts once each, a custom lift by its name, and leaves a complex out', () => {
    const { programLifts } = focusProgramContext({ program: 'custom', programSpecs, dashboard: null, customLifts, defaultIncrement: 5 });
    expect(programLifts).toEqual(['Squat', 'Zercher Squat']);
  });

  it('has no workouts without a macrocycle', () => {
    expect(focusProgramContext({ program: 'custom', programSpecs, dashboard: null, customLifts, defaultIncrement: 5 }).workouts).toEqual([]);
  });

  it('dates each workout as the dashboard does and marks logged and skipped ones done', () => {
    const { workouts } = focusProgramContext({
      program: 'custom',
      programSpecs,
      dashboard: dashboard({ completedWorkoutNums: [1], dateOverrides: { 2: '2026-10-09' } }),
      customLifts,
      defaultIncrement: 5,
    });
    expect(workouts).toEqual([
      { workoutNum: 1, week: 1, date: '2026-10-05', done: true },
      { workoutNum: 2, week: 1, date: '2026-10-09', done: false },
    ]);
  });

  it('rounds a wave to the program’s first increment, and says when its rows differ', () => {
    expect(focusProgramContext({ program: 'custom', programSpecs, dashboard: null, customLifts, defaultIncrement: 10 }).waveIncrements).toEqual({
      plate: 5,
      plateVaries: true,
    });
    expect(focusProgramContext({ program: 'custom', programSpecs: [], dashboard: null, customLifts, defaultIncrement: 10 }).waveIncrements).toEqual({
      plate: 10,
      plateVaries: false,
    });
  });
});

describe('focus target lists and names', () => {
  it('lists the areas, then the qualities, leaving one out and labelling them', () => {
    const [areas, qualities] = focusTargetGroups('Shoulders', (target) => `Next: ${target}`);
    expect(areas?.heading).toBe('Muscle areas');
    expect(areas?.options.map(([value]) => value)).not.toContain('Shoulders');
    expect(areas?.options[0]).toEqual(['Biceps', 'Next: Biceps']);
    expect(qualities?.heading).toBe('Strength qualities');
    expect(qualities?.options.length).toBeGreaterThan(0);
  });

  it('names a period and an area’s color key', () => {
    expect(focusPeriodName('macrocycle')).toBe('For the macrocycle');
    expect(focusAreaKey('Back')).toBe('Back');
    expect(focusAreaKey('Power')).toBe('Quality');
  });
});

describe('edit descriptions', () => {
  const before = focusBlock({ pool: [poolEntry('Lateral Raise'), poolEntry('Face Pull')] });

  it('says which lift an edit added or removed, and nothing for a new area', () => {
    expect(poolChange(before, { pool: [...before.pool, poolEntry('Shrug')] })).toBe('Added Shrug to the Shoulders pool.');
    expect(poolChange(before, { pool: [poolEntry('Face Pull')] })).toBe('Removed Lateral Raise from the Shoulders pool.');
    expect(poolChange(before, { area: 'Back', pool: [poolEntry('Row')] })).toBeNull();
    expect(poolChange(before, { selection: 'rotate' })).toBeNull();
  });

  it('names the lift whose settings changed, and none when a lift came or went', () => {
    expect(settingsChangedLift(before, { pool: [poolEntry('Lateral Raise', { sets: 4 }), poolEntry('Face Pull')] })).toBe('Lateral Raise');
    expect(settingsChangedLift(before, { pool: [poolEntry('Lateral Raise')] })).toBeUndefined();
  });

  it('sends the later of the shown and saved versions, and none when the API sent none', () => {
    expect(editVersion(3, 5)).toBe(5);
    expect(editVersion(4, undefined)).toBe(4);
    expect(editVersion(undefined, undefined)).toBeUndefined();
  });
});

describe('this week', () => {
  it('counts the workouts over the guide', () => {
    expect(weekGuideLine([focusPlan({ over: true }), focusPlan({ over: false })])).toBe('1 of 2 workouts over the guide');
    expect(weekGuideLine([focusPlan({ over: false })])).toBe('Every workout fits the guide');
  });

  it('lists a block’s overlapping lifts once each', () => {
    const block = focusBlock({ id: 'b1' });
    const group = planGroup({ block, overlap: { lifts: ['Overhead Press'], mode: 'reduce' } });
    expect(detectedOverlap([focusPlan({ groups: [group] }), focusPlan({ groups: [group] })], 'b1')).toEqual(['Overhead Press']);
    expect(detectedOverlap([focusPlan({ groups: [group] })], 'other')).toEqual([]);
  });

  it('says what the overlap check found', () => {
    expect(overlapHint('Shoulders', null)).toBe('Per-lift rules below also apply.');
    expect(overlapHint('Shoulders', ['Overhead Press'])).toBe('This week, Overhead Press trains shoulders. Per-lift rules below also apply.');
    expect(overlapHint('Shoulders', ['Overhead Press', 'Push Press'])).toBe(
      'This week, Overhead Press, Push Press train shoulders. Per-lift rules below also apply.',
    );
    expect(overlapHint('Shoulders', [])).toBe('No lift planned this week has shoulders as a primary mover. Per-lift rules below also apply.');
  });
});

// spec: requirement-366
describe('what a failed save says (#3411)', () => {
  const shoulders = focusBlock({ id: 'sh', area: 'Shoulders' });
  const back = focusBlock({ id: 'bk', area: 'Back' });
  const both = new Set(['sh', 'bk']);

  const none = new Set<string>();
  const failedWith = (...changes: FocusChange[]) => changes.map((change) => ({ change, stale: false }));

  it('names the block’s area and the setting that didn’t save', () => {
    const change = focusEditChange(shoulders, { period: 'quarterly', version: 3 });
    expect(change).toEqual({ kind: 'edit', blockId: 'sh', area: 'Shoulders', fields: ['period'] });
    expect(focusSaveFailureMessage(failedWith(change), both, none, 'page')).toBe(
      'Your change to the Shoulders block’s period didn’t save, so the page now shows what was saved.',
    );
  });

  it('puts one block’s failed edits together, and lists each block’s', () => {
    const failed = failedWith(
      focusEditChange(shoulders, { period: 'monthly' }),
      focusEditChange(back, { pool: [] }),
      focusEditChange(shoulders, { overlap: 'swap', selection: 'rotate' }),
      { kind: 'guide' },
    );
    expect(focusSaveFailureMessage(failed, both, none, 'screen')).toBe(
      'Your change to the Shoulders block’s period, overlap rule and selection, your change to the Back block’s lifts and your change to the daily focus guide didn’t save, so the screen now shows what was saved.',
    );
  });

  it('names a new area as the one change, whatever lifts came with it', () => {
    expect(focusEditChange(shoulders, { area: 'Back', pool: [], selection: 'pick' })).toMatchObject({ fields: ['area'] });
  });

  it('says a block no longer exists when the re-read doesn’t list it', () => {
    const failed = failedWith(focusEditChange(shoulders, { period: 'quarterly' }));
    expect(focusSaveFailureMessage(failed, new Set(['bk']), none, 'page')).toBe('The Shoulders block no longer exists.');
    // A removal whose block is gone did what it was for; the rest is still said.
    expect(
      focusSaveFailureMessage(
        failedWith({ kind: 'remove', blockId: 'sh', area: 'Shoulders' }, { kind: 'priority', blockId: 'bk', area: 'Back' }),
        new Set(['bk']),
        none,
        'page',
      ),
    ).toBe('Your change to the Back block’s priority didn’t save, so the page now shows what was saved.');
  });

  it('says nothing of a failed change to a block the lifter then removed', () => {
    const failed = failedWith(focusEditChange(shoulders, { period: 'quarterly' }));
    expect(focusSaveFailureMessage(failed, new Set(['bk']), new Set(['sh']), 'screen')).toBeNull();
  });

  it('says a refused stale edit can be made again, and names a failed add and removal', () => {
    expect(focusSaveFailureMessage([{ change: focusEditChange(back, { deload: 'skip' }), stale: true }], both, none, 'screen')).toBe(
      'A focus block changed after this screen loaded it, so your change to the Back block’s deload choice didn’t save. The screen now shows the block as saved, so you can make the change again.',
    );
    expect(
      focusSaveFailureMessage(failedWith({ kind: 'add', area: 'Core' }, { kind: 'remove', blockId: 'bk', area: 'Back' }), both, none, 'page'),
    ).toBe('Adding a Core block and removing the Back block didn’t save, so the page now shows what was saved.');
  });

  it('gives a refused stale edit its reason, and a save that failed otherwise its own', () => {
    const failed = [
      { change: focusEditChange(back, { deload: 'skip' }), stale: true },
      { change: { kind: 'guide' } as const, stale: false },
    ];
    expect(focusSaveFailureMessage(failed, both, none, 'page')).toBe(
      'Your change to the daily focus guide didn’t save, so the page now shows what was saved. A focus block changed after this page loaded it, so your change to the Back block’s deload choice didn’t save. The page now shows the block as saved, so you can make the change again.',
    );
  });

  it('falls back to the general message when it knows nothing to name', () => {
    expect(focusSaveFailureMessage([], both, none, 'page')).toBe('A change didn’t save, so the page now shows what was saved.');
  });

  it('keeps the failures until the blocks are re-read, then forgets them', () => {
    const failures = new FocusSaveFailures();
    expect(failures.message(both, 'page')).toBeNull();
    failures.record(focusEditChange(shoulders, { period: 'monthly' }), false);
    failures.record(focusEditChange(back, { pool: [] }), false);
    failures.removedBlock('bk');
    expect(failures.message(new Set(['sh']), 'page')).toBe(
      'Your change to the Shoulders block’s period didn’t save, so the page now shows what was saved.',
    );
    failures.clear();
    expect(failures.message(both, 'page')).toBeNull();
  });
});

// spec: requirement-367
describe('the week preview’s key (#3446)', () => {
  it('round-trips each workout’s number and date', () => {
    const key = focusWeekKey([
      { workoutNum: 4, date: '2026-11-16' },
      { workoutNum: 5, date: '2026-11-18' },
    ]);
    expect(focusWeekDays(key)).toEqual([
      { workoutNum: 4, date: '2026-11-16' },
      { workoutNum: 5, date: '2026-11-18' },
    ]);
    expect(focusWeekDays(focusWeekKey([]))).toEqual([]);
  });
});

// spec: requirement-368
describe("This week's rows (#3516)", () => {
  const workouts = [
    { workoutNum: 1, week: 1, date: '2026-11-21', done: false },
    { workoutNum: 2, week: 1, date: '2026-11-18', done: false },
    { workoutNum: 3, week: 1, date: '2026-11-20', done: false },
  ];

  it('lists the workouts in date order, not by number', () => {
    const plans = [1, 2, 3].map((workoutNum) => focusPlan({ workoutNum }));
    expect(focusWeekRows(plans, workouts).map((row) => row.day)).toEqual(['Wed, Nov 18', 'Fri, Nov 20', 'Sat, Nov 21']);
    // A workout whose date isn't known goes last, by its number.
    expect(focusWeekRows([focusPlan({ workoutNum: 9 }), ...plans], workouts).map((row) => row.day)[3]).toBe('Workout 9');
  });

  it('says why a day’s sets are fewer than its lifts’ own', () => {
    const shoulders = focusBlock({ area: 'Shoulders' });
    const reduced = planGroup({
      block: shoulders,
      items: [planItem('Arnold Press', 2, { reducedFrom: 3 }), planItem('Face Pull', 2, { reducedFrom: 3 })],
      overlap: { lifts: ['Overhead Press'], mode: 'reduce' },
    });
    const [row] = focusWeekRows([focusPlan({ workoutNum: 2, groups: [reduced], sets: 4, seconds: 480 })], workouts);
    expect(row).toMatchObject({ lifts: ['Arnold Press', 'Face Pull'], totals: '4 sets · 8 min', why: 'Reduced: Overhead Press trains shoulders' });

    const deload = planGroup({ block: shoulders, items: [planItem('Face Pull', 2, { deloadFrom: 3 })], trimmed: ['Lateral Raise'] });
    expect(focusWeekRows([focusPlan({ workoutNum: 2, groups: [deload], over: true })], workouts)[0]).toMatchObject({
      why: 'Deload week: Shoulders sets halved. Trimmed: Lateral Raise',
      totals: '6 sets · 10 min · over the guide',
    });
    expect(focusWeekRows([focusPlan({ workoutNum: 2 })], workouts)[0]?.why).toBeNull();
  });
});
