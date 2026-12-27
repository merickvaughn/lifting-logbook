import type { CustomLiftResponse, LiftingProgramSpecResponse, SetResponse } from '@lifting-logbook/types';
import { bodyweightLift, planLoggerLift, toLoggedSet } from './loggerLift';

const spec = (overrides: Partial<LiftingProgramSpecResponse> = {}): LiftingProgramSpecResponse => ({
  week: 1,
  lift: 'Squat',
  order: 1,
  offset: 0,
  increment: 5,
  sets: 3,
  reps: 5,
  amrap: false,
  warmUpPct: '0.4,0.5',
  wtDecrementPct: 0,
  activation: '',
  ...overrides,
});

const set = (setNum: number, weight: number, reps: number, extra: Partial<SetResponse> = {}): SetResponse => ({
  id: `r${setNum}`,
  setNum,
  weight,
  reps,
  amrap: false,
  notes: '',
  ...extra,
});

const unlogged = { planned: true, sets: [] };

describe('planLoggerLift', () => {
  it('plans the warm-ups and working sets from the row and the max', () => {
    const { warmUpSets, workingSets } = planLoggerLift({
      workoutLift: unlogged,
      spec: spec({ wtDecrementPct: 0 }),
      liftMax: 200,
      progression: undefined,
      unit: 'lbs',
    });
    expect(warmUpSets).toEqual([
      { reps: 5, totalLoad: 80 },
      { reps: 4, totalLoad: 100 },
    ]);
    expect(workingSets.map((s) => [s.setNum, s.totalLoad, s.reps])).toEqual([
      [1, 200, 5],
      [2, 200, 5],
      [3, 200, 5],
    ]);
    expect(workingSets.every((s) => s.existing === undefined)).toBe(true);
  });

  it('marks the last of the heaviest working sets AMRAP when the row says so (#1086, #1819)', () => {
    const straight = planLoggerLift({ workoutLift: unlogged, spec: spec({ amrap: true }), liftMax: 200, progression: undefined, unit: 'lbs' });
    expect(straight.workingSets.map((s) => s.amrap)).toEqual([false, false, true]);
    // A descending row's heaviest set is its first.
    const descending = planLoggerLift({
      workoutLift: unlogged,
      spec: spec({ amrap: true, wtDecrementPct: 0.1 }),
      liftMax: 200,
      progression: undefined,
      unit: 'lbs',
    });
    expect(descending.workingSets.map((s) => s.amrap)).toEqual([true, false, false]);
    // Without the flag, no set is.
    const plain = planLoggerLift({ workoutLift: unlogged, spec: spec(), liftMax: 200, progression: undefined, unit: 'lbs' });
    expect(plain.workingSets.some((s) => s.amrap)).toBe(false);
  });

  it('puts each logged set on the planned set of its number, and an extra one after them', () => {
    const { workSets, workingSets } = planLoggerLift({
      workoutLift: { planned: false, sets: [set(2, 205, 4, { notes: 'heavy' }), set(5, 150, 10)] },
      spec: spec(),
      liftMax: 200,
      progression: undefined,
      unit: 'lbs',
    });
    expect(workSets).toHaveLength(3);
    expect(workingSets.map((s) => [s.setNum, s.existing?.id])).toEqual([
      [1, undefined],
      [2, 'r2'],
      [3, undefined],
      [5, 'r5'],
    ]);
    expect(workingSets[1]?.existing).toMatchObject({ weight: 205, reps: 4, notes: 'heavy' });
    // The extra set shows what was logged.
    expect(workingSets[3]).toMatchObject({ totalLoad: 150, reps: 10 });
  });

  it('reads a planned lift’s sets as none logged', () => {
    const { workingSets } = planLoggerLift({
      workoutLift: { planned: true, sets: [set(1, 200, 5)] },
      spec: spec(),
      liftMax: 200,
      progression: undefined,
      unit: 'lbs',
    });
    expect(workingSets.every((s) => s.existing === undefined)).toBe(true);
  });
});

describe('toLoggedSet', () => {
  it('keeps what the logger shows and sends, and leaves out what is absent', () => {
    expect(toLoggedSet(set(1, 200, 5))).toEqual({ id: 'r1', weight: 200, reps: 5, notes: '' });
    expect(toLoggedSet(set(1, 25, 8, { loggedBodyWeight: 180, plannedWeight: 25, holdsMax: true }))).toEqual({
      id: 'r1',
      weight: 25,
      reps: 8,
      notes: '',
      holdsMax: true,
      plannedWeight: 25,
      loggedBodyWeight: 180,
    });
  });
});

describe('bodyweightLift', () => {
  it('finds a catalog bodyweight lift by any of its names, with its warm-up implement', () => {
    expect(bodyweightLift('Chin-up', [])).toEqual({ implement: 'lat pulldown' });
    expect(bodyweightLift('Squat', [])).toBeUndefined();
  });

  it('follows a custom lift’s own flag', () => {
    const custom = { id: 'c1', name: 'Ring Row', isBodyweightComponent: true } as CustomLiftResponse;
    expect(bodyweightLift('Ring Row', [custom])).toEqual({ implement: undefined });
  });
});
