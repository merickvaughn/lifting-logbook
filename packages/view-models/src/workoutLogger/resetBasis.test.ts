import type { LastSetPlan, LiftingProgramSpecResponse } from '@lifting-logbook/types';
import type { ProgressionPlan } from '../workoutPlan';
import { complexResetBasis, isOffWeek, liftResetBasis } from './resetBasis';

const spec = (overrides: Partial<LiftingProgramSpecResponse> = {}): LiftingProgramSpecResponse => ({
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

const progression: ProgressionPlan = { rule: { type: 'linear', repsLow: 5, repsHigh: 8, increment: 10 } };
const workSets = [
  { setNum: 1, totalLoad: 200 },
  { setNum: 2, totalLoad: 200 },
];
const base = { workoutLift: {}, spec: spec(), progression, trainingMax: 250, workSets, offWeek: false };

describe('isOffWeek', () => {
  it('is true when any row is a test or deload week', () => {
    expect(isOffWeek([undefined, spec({ weekType: 'deload' })])).toBe(true);
    expect(isOffWeek([spec(), undefined])).toBe(false);
  });
});

describe('liftResetBasis', () => {
  it("reads the row's target, load share and each planned set", () => {
    expect(liftResetBasis({ ...base, spec: spec({ loadPct: 0.9 }) })).toEqual({
      type: 'linear',
      target: 5,
      increment: 10,
      loadShare: 0.9,
      trainingMax: 250,
      planned: [
        { setNum: 1, weight: 200 },
        { setNum: 2, weight: 200 },
      ],
      lastSetIncrement: 5,
    });
  });

  it('reads the top of the range for a lift with no row, and a max of 0 as none', () => {
    const basis = liftResetBasis({ ...base, spec: undefined, trainingMax: 0 });
    expect(basis?.target).toBe(8);
    expect(basis?.trainingMax).toBeNull();
    expect(basis).not.toHaveProperty('lastSetIncrement');
  });

  it('offers nothing in an off week, on a row that holds the max, for a second occurrence or with no progression', () => {
    expect(liftResetBasis({ ...base, offWeek: true })).toBeUndefined();
    expect(liftResetBasis({ ...base, spec: spec({ holdsMax: true }) })).toBeUndefined();
    expect(liftResetBasis({ ...base, workoutLift: { occurrence: 1 } })).toBeUndefined();
    expect(liftResetBasis({ ...base, progression: undefined })).toBeUndefined();
  });

  it("keeps the slot's last-set plan, except on a work/rest clock", () => {
    const lastSet: LastSetPlan = { style: 'drop', stages: 2, reps: null, dropPct: 20, rule: 'first' };
    expect(liftResetBasis({ ...base, workoutLift: { lastSet } })?.lastSet).toEqual(lastSet);
    const clock = { kind: 'workrest' as const, workSeconds: 30, restSeconds: 30, rounds: 3 };
    expect(liftResetBasis({ ...base, workoutLift: { lastSet, groupTiming: clock } })).not.toHaveProperty('lastSet');
  });
});

describe('complexResetBasis', () => {
  const complex = {
    complexId: 'c1',
    planned: { complex: { ownMax: true }, tm: 135 },
    spec: spec({ loadPct: 0.8, increment: 2.5 }),
    added: false,
    workWeights: [95, 105],
    offWeek: false,
  };

  it("reads the complex's own max, its row's share and increment, and its planned weights", () => {
    expect(complexResetBasis(complex)).toEqual({
      complexId: 'c1',
      trainingMax: 135,
      loadShare: 0.8,
      increment: 2.5,
      added: false,
      planned: [95, 105],
    });
  });

  it('offers nothing for a complex with no max of its own, on a row that holds the max, or in an off week', () => {
    expect(complexResetBasis({ ...complex, planned: { complex: {}, tm: 135 } })).toBeUndefined();
    expect(complexResetBasis({ ...complex, spec: spec({ holdsMax: true }) })).toBeUndefined();
    expect(complexResetBasis({ ...complex, offWeek: true })).toBeUndefined();
    expect(complexResetBasis({ ...complex, complexId: undefined })).toBeUndefined();
  });
});
