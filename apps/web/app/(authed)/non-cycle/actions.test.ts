import type {
  CustomLiftResponse,
  LiftingProgramSpecResponse,
  TrainingMaxResponse,
  UserSettingsResponse,
} from '@lifting-logbook/types';

jest.mock('@/lib/api', () => ({
  fetchAllLiftMetadata: jest.fn(),
  fetchCustomLifts: jest.fn(),
  fetchProgramSpec: jest.fn(),
  fetchTrainingMaxes: jest.fn(),
}));
jest.mock('@/lib/active-program', () => ({ getUserSettings: jest.fn() }));

import { fetchAllLiftMetadata, fetchCustomLifts, fetchProgramSpec, fetchTrainingMaxes } from '@/lib/api';
import { getUserSettings } from '@/lib/active-program';
import { readNonCycleMaxReset } from './actions';

const row = (lift: string, week: number, extra: Partial<LiftingProgramSpecResponse> = {}): LiftingProgramSpecResponse => ({
  week,
  lift,
  order: 1,
  offset: 0,
  increment: 5,
  sets: 3,
  reps: 5,
  amrap: false,
  warmUpPct: '',
  wtDecrementPct: 0,
  activation: 'none',
  ...extra,
});
const max = (lift: string, weight: number, unit: 'lbs' | 'kg' = 'lbs'): TrainingMaxResponse => ({
  lift,
  weight,
  unit,
  dateUpdated: '2026-11-01',
});
const settings = (activeProgram: string | null): UserSettingsResponse => ({
  activeProgram,
  workoutSchedule: null,
  defaultWeightIncrement: null,
  unit: null,
  lengthUnit: 'in',
  defaultProgression: null,
  bodyFatFormula: null,
  midThighDistanceCm: 15.24,
  phaseSuggestionDays: 14,
  complianceGoal: 90,
});

describe('readNonCycleMaxReset (#1719)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(getUserSettings).mockResolvedValue(settings('5-3-1'));
    jest.mocked(fetchAllLiftMetadata).mockResolvedValue([]);
    jest.mocked(fetchCustomLifts).mockResolvedValue([]);
  });

  it('reads each lift from its first training-week row that moves its max, against its max in lbs', async () => {
    jest.mocked(fetchProgramSpec).mockResolvedValue([
      row('Squat', 2, { reps: 3 }),
      row('Squat', 1),
      row('Bench Press', 1, { weekType: 'deload', reps: 1 }),
      row('Bench Press', 2, { progression: 'double', repsLow: 8, reps: 10, increment: 2.5 }),
      row('Deadlift', 1, { holdsMax: true }),
      row('complex:c-bear', 1),
      row('Pull-up', 1),
      row('Overhead Press', 1),
    ]);
    jest.mocked(fetchTrainingMaxes).mockResolvedValue([
      max('Squat', 300),
      max('Bench Press', 100, 'kg'),
      max('Deadlift', 400),
      max('Pull-up', 50),
    ]);

    const result = await readNonCycleMaxReset();

    expect(fetchProgramSpec).toHaveBeenCalledWith('5-3-1');
    expect(fetchTrainingMaxes).toHaveBeenCalledWith('5-3-1');
    expect(result?.program).toBe('5-3-1');
    // Deadlift's only row holds its max, the complex has no lift max, Pull-up is a bodyweight lift
    // and Overhead Press has no max.
    expect(result?.lifts.map((l) => l.lift)).toEqual(['Squat', 'Bench Press']);
    expect(result?.lifts[0]).toEqual({
      lift: 'Squat',
      type: 'linear',
      target: 5,
      increment: 5,
      loadShare: 1,
      trainingMax: 300,
      added: true,
      planned: [],
      since: '2026-11-01',
    });
    expect(result?.lifts[1]).toMatchObject({ type: 'double', target: 10, increment: 2.5 });
    expect(result?.lifts[1].trainingMax).toBeCloseTo(220.46, 2);
    expect(result?.customLifts).toEqual([]);
  });

  it("holds a lift to its row's top-set target when the row gives each set its own (#1819)", async () => {
    jest.mocked(fetchProgramSpec).mockResolvedValue([
      row('Squat', 1, { reps: 5, sets: 3, ascending: true, setReps: [5, 3, 1] }),
      row('Bench Press', 1, { reps: 5, sets: 3, setReps: [3, 5, 5] }),
    ]);
    jest.mocked(fetchTrainingMaxes).mockResolvedValue([max('Squat', 300), max('Bench Press', 200)]);

    const result = await readNonCycleMaxReset();

    // Squat climbs to its last set, a single; Bench Press's top set is its first, a triple.
    expect(result?.lifts.map((l) => [l.lift, l.target])).toEqual([['Squat', 1], ['Bench Press', 3]]);
  });

  it('leaves out a custom lift flagged as a bodyweight lift', async () => {
    jest.mocked(fetchProgramSpec).mockResolvedValue([row('Ring Dip', 1, { progression: 'linear' })]);
    jest.mocked(fetchTrainingMaxes).mockResolvedValue([max('Ring Dip', 45)]);
    const ringDip: CustomLiftResponse = {
      id: 'custom-1',
      name: 'Ring Dip',
      classification: 'accessory',
      movementProfile: { patterns: ['push'], jointActions: ['extension'], complexity: 'compound' },
      isBodyweightComponent: true,
      isCustom: true,
      createdAt: '2026-11-01T00:00:00.000Z',
    };

    expect((await readNonCycleMaxReset())?.lifts.map((l) => l.lift)).toEqual(['Ring Dip']);
    jest.mocked(fetchCustomLifts).mockResolvedValue([ringDip]);
    const withRingDip = await readNonCycleMaxReset();
    expect(withRingDip?.lifts).toEqual([]);
    // Only each custom lift's id and name go to the page.
    expect(withRingDip?.customLifts).toEqual([{ id: 'custom-1', name: 'Ring Dip' }]);
    // Every row named its type, so no lift metadata was read.
    expect(fetchAllLiftMetadata).not.toHaveBeenCalled();
  });

  it('offers nothing with no active program', async () => {
    jest.mocked(getUserSettings).mockResolvedValue(settings(null));

    expect(await readNonCycleMaxReset()).toBeNull();
    expect(fetchProgramSpec).not.toHaveBeenCalled();
  });

  it('throws when a read fails, for the page to report', async () => {
    jest.mocked(fetchProgramSpec).mockRejectedValue(new Error('API unavailable'));
    jest.mocked(fetchTrainingMaxes).mockResolvedValue([]);

    await expect(readNonCycleMaxReset()).rejects.toThrow('API unavailable');
  });
});
