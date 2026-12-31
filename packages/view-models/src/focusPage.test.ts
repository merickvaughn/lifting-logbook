import type { LiftingProgramSpecResponse, MacrocycleDashboardResponse } from '@lifting-logbook/types';
import {
  detectedOverlap,
  editVersion,
  focusAreaKey,
  focusPeriodName,
  focusProgramContext,
  focusTargetGroups,
  overlapHint,
  poolChange,
  settingsChangedLift,
  weekGuideLine,
} from './focusPage';
import { focusBlock, focusPlan, planGroup, poolEntry } from './focusPlanFixture.test-support';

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
