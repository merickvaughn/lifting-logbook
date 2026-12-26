import type { LiftingProgramSpecResponse } from '@lifting-logbook/types';
import { currentWorkoutCandidates, macrocycleWorkouts, type DashboardWorkoutInputs } from './currentWorkout';

const row = (week: number, offset: number): LiftingProgramSpecResponse => ({
  week,
  lift: 'Squat',
  order: 1,
  offset,
  increment: 5,
  sets: 3,
  reps: 5,
  amrap: false,
  warmUpPct: '0.4,0.5,0.6',
  wtDecrementPct: 0,
  activation: '',
});

// A program with no canonical length runs the weeks its spec has: two weeks, three days each,
// starting Monday 2026-12-21, so workouts 1-3 fall on the 21st, 23rd and 25th.
const SPECS = [1, 2].flatMap((week) => [0, 2, 4].map((offset) => row(week, offset)));
const PROGRAM = '0b9f6a4e-3c1d-4f7a-9e2b-1a2b3c4d5e6f';

const dashboard = (overrides: Partial<DashboardWorkoutInputs> = {}): DashboardWorkoutInputs => ({
  program: PROGRAM,
  macrocycleStartDate: '2026-12-21',
  weeks: [],
  dateOverrides: {},
  loggedDates: {},
  skippedWorkoutNums: [],
  completedWorkoutNums: [],
  ...overrides,
});

describe('macrocycleWorkouts', () => {
  it('dates each workout and judges it against today', () => {
    const workouts = macrocycleWorkouts(dashboard({ completedWorkoutNums: [1] }), SPECS, '2026-12-24');
    expect(workouts.slice(0, 4)).toEqual([
      { workoutNum: 1, week: 1, date: '2026-12-21', status: 'completed' },
      { workoutNum: 2, week: 1, date: '2026-12-23', status: 'missed' },
      { workoutNum: 3, week: 1, date: '2026-12-25', status: 'upcoming' },
      { workoutNum: 4, week: 2, date: '2026-12-28', status: 'upcoming' },
    ]);
  });

  it('dates a workout by its override and its logged day, as the dashboard does', () => {
    const workouts = macrocycleWorkouts(
      dashboard({ dateOverrides: { 2: '2026-12-26' }, loggedDates: { 1: '2026-12-22' }, completedWorkoutNums: [1] }),
      SPECS,
      '2026-12-24',
    );
    expect(workouts[0]?.date).toBe('2026-12-22');
    expect(workouts[1]).toMatchObject({ date: '2026-12-26', status: 'upcoming' });
  });

  it('runs the length chosen for the macrocycle (#2675)', () => {
    expect(macrocycleWorkouts(dashboard({ lengthWeeks: 4 }), SPECS, '2026-12-24')).toHaveLength(12);
    expect(macrocycleWorkouts(dashboard(), SPECS, '2026-12-24')).toHaveLength(6);
  });
});

describe('currentWorkoutCandidates', () => {
  const upNext = (inputs: DashboardWorkoutInputs, today: string) => currentWorkoutCandidates(inputs, SPECS, today).upNext;

  it('offers the first upcoming workout, past a missed one', () => {
    expect(upNext(dashboard({ completedWorkoutNums: [1] }), '2026-12-24')?.workoutNum).toBe(3);
  });

  it('offers the last workout with a set logged, whatever its date, for the caller to check', () => {
    // A missed workout logged late keeps its own date, and one done early its future date: the
    // dashboard's logged day is the session's, not the day the sets were logged.
    expect(currentWorkoutCandidates(dashboard({ completedWorkoutNums: [2] }), SPECS, '2026-12-28').lastLogged).toMatchObject({
      workoutNum: 2,
      date: '2026-12-23',
      status: 'completed',
    });
    expect(currentWorkoutCandidates(dashboard({ completedWorkoutNums: [1, 5] }), SPECS, '2026-12-21').lastLogged?.workoutNum).toBe(5);
    expect(currentWorkoutCandidates(dashboard(), SPECS, '2026-12-21').lastLogged).toBeUndefined();
  });

  it('skips a skipped workout', () => {
    expect(upNext(dashboard({ skippedWorkoutNums: [3] }), '2026-12-24')?.workoutNum).toBe(4);
  });

  it('offers the first missed workout once none is upcoming (#2926)', () => {
    expect(upNext(dashboard({ completedWorkoutNums: [1, 3] }), '2027-01-10')).toMatchObject({ workoutNum: 2, status: 'missed' });
  });

  it('offers no next workout when every workout is done', () => {
    const all = currentWorkoutCandidates(dashboard({ completedWorkoutNums: [1, 2, 3, 4, 5, 6] }), SPECS, '2026-12-24');
    expect(all.upNext).toBeUndefined();
    expect(all.lastLogged?.workoutNum).toBe(6);
  });

  it('reads an older API without the lists as nothing done or skipped', () => {
    const old = dashboard();
    delete (old as Partial<DashboardWorkoutInputs>).completedWorkoutNums;
    delete (old as Partial<DashboardWorkoutInputs>).skippedWorkoutNums;
    expect(upNext(old, '2026-12-21')?.workoutNum).toBe(1);
  });
});
