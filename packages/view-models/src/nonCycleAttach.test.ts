import type { LiftingProgramSpecResponse, MacrocycleDashboardResponse } from '@lifting-logbook/types';
import { attachTargets, readAttachOffer, suggestedTarget, type AttachTarget } from './nonCycleAttach';

// Add to your macrocycle on a non-cycle workout (#2790), shared by web and mobile (#3265). The
// program is one of the lifter's own, which runs its rows as written; a preset such as 5-3-1 tiles them.
const PROGRAM = 'my-plan';

const row = (week: number, offset: number): LiftingProgramSpecResponse => ({
  week,
  lift: 'Squat',
  order: 1,
  offset,
  increment: 5,
  sets: 3,
  reps: 5,
  amrap: false,
  warmUpPct: '',
  wtDecrementPct: 0,
  activation: 'none',
});
const SPECS = [row(1, 0), row(1, 2), row(2, 0), row(2, 2)];

const dashboard = (over: Partial<MacrocycleDashboardResponse> = {}): MacrocycleDashboardResponse => ({
  program: '5-3-1',
  macrocycleNum: 3,
  macrocycleStartDate: '2026-12-01',
  weeks: [],
  currentWeekType: 'training',
  dateOverrides: {},
  loggedDates: {},
  skippedWorkoutNums: [],
  completedWorkoutNums: [],
  liftOverrides: {},
  loggedSetCounts: [],
  ...over,
});

const target = (workoutNum: number, date: string): AttachTarget => ({ workoutNum, week: 1, date, skipped: false });

describe('attachTargets (#2790)', () => {
  it('lists the workouts with nothing logged, dated as the dashboard dates them, skips marked', () => {
    const targets = attachTargets(PROGRAM, SPECS, dashboard({ completedWorkoutNums: [1], skippedWorkoutNums: [3], dateOverrides: { 2: '2026-12-04' } }));
    expect(targets).toEqual([
      { workoutNum: 2, week: 1, date: '2026-12-04', skipped: false },
      { workoutNum: 3, week: 2, date: '2026-12-08', skipped: true },
      { workoutNum: 4, week: 2, date: '2026-12-10', skipped: false },
    ]);
  });

  it('runs the macrocycle at the length chosen for it', () => {
    // Two weeks run twice: the last two workouts are week 4's.
    const targets = attachTargets(PROGRAM, SPECS, dashboard({ lengthWeeks: 4 }));
    expect(targets.map((t) => [t.workoutNum, t.week])).toEqual([[1, 1], [2, 1], [3, 2], [4, 2], [5, 3], [6, 3], [7, 4], [8, 4]]);
  });
});

describe('suggestedTarget (#2790)', () => {
  const targets = [target(2, '2026-12-03'), target(3, '2026-12-08'), target(4, '2026-12-10')];

  it("offers the workout dated the non-cycle workout's day", () => {
    expect(suggestedTarget(targets, '2026-12-08')?.workoutNum).toBe(3);
  });
  it('else the last one dated before it', () => {
    expect(suggestedTarget(targets, '2026-12-09')?.workoutNum).toBe(3);
  });
  it('else the first', () => {
    expect(suggestedTarget(targets, '2026-12-01')?.workoutNum).toBe(2);
    expect(suggestedTarget([], '2026-12-01')).toBeUndefined();
  });
});

describe('readAttachOffer (#3265)', () => {
  const reader = (over: { dashboard?: MacrocycleDashboardResponse | null; current?: boolean } = {}) => ({
    fetchMacrocycleDashboard: jest.fn(async () => (over.dashboard === undefined ? dashboard() : over.dashboard)),
    fetchProgramSpec: jest.fn(async () => SPECS),
    fetchMacrocycles: jest.fn(async () => [
      { id: 'mc-2', current: false },
      { id: 'mc-3', current: over.current ?? true },
    ]),
  });

  it("offers the current macrocycle's id, number, start and targets", async () => {
    const r = reader();
    const offer = await readAttachOffer(r, PROGRAM);
    expect(r.fetchMacrocycleDashboard).toHaveBeenCalledWith(PROGRAM);
    expect(offer).toEqual({
      program: PROGRAM,
      macrocycleNum: 3,
      macrocycleId: 'mc-3',
      startDate: '2026-12-01',
      targets: attachTargets(PROGRAM, SPECS, dashboard()),
    });
    expect(offer?.targets).toHaveLength(4);
  });

  it('offers nothing with no macrocycle under way', async () => {
    expect(await readAttachOffer(reader({ dashboard: null }), PROGRAM)).toBeNull();
    expect(await readAttachOffer(reader({ current: false }), PROGRAM)).toBeNull();
  });

  it('rejects when a read fails', async () => {
    const r = { ...reader(), fetchMacrocycles: jest.fn(async () => Promise.reject(new Error('offline'))) };
    await expect(readAttachOffer(r, PROGRAM)).rejects.toThrow('offline');
  });
});
