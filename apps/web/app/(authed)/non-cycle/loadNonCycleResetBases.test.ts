import type {
  CustomLiftResponse,
  LiftingProgramSpecResponse,
  TrainingMaxResponse,
  UserSettingsResponse,
} from '@lifting-logbook/types';

jest.mock('@/lib/api', () => ({
  fetchAllLiftMetadata: jest.fn(),
  fetchProgramSpec: jest.fn(),
  fetchTrainingMaxes: jest.fn(),
}));
jest.mock('@/lib/active-program', () => ({ getUserSettings: jest.fn() }));

import { fetchAllLiftMetadata, fetchProgramSpec, fetchTrainingMaxes } from '@/lib/api';
import { getUserSettings } from '@/lib/active-program';
import { loadNonCycleResetBases } from './loadNonCycleResetBases';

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
  defaultProgression: null,
});

describe('loadNonCycleResetBases (#1719)', () => {
  let errorSpy: jest.SpyInstance;

  beforeEach(() => {
    jest.clearAllMocks();
    errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    jest.mocked(getUserSettings).mockResolvedValue(settings('5-3-1'));
    jest.mocked(fetchAllLiftMetadata).mockResolvedValue([]);
  });

  afterEach(() => errorSpy.mockRestore());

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

    const result = await loadNonCycleResetBases([]);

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
    });
    expect(result?.lifts[1]).toMatchObject({ type: 'double', target: 10, increment: 2.5 });
    expect(result?.lifts[1].trainingMax).toBeCloseTo(220.46, 2);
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

    expect((await loadNonCycleResetBases([]))?.lifts.map((l) => l.lift)).toEqual(['Ring Dip']);
    expect((await loadNonCycleResetBases([ringDip]))?.lifts).toEqual([]);
    // Every row named its type, so no lift metadata was read.
    expect(fetchAllLiftMetadata).not.toHaveBeenCalled();
  });

  it('offers nothing with no active program', async () => {
    jest.mocked(getUserSettings).mockResolvedValue(settings(null));

    expect(await loadNonCycleResetBases([])).toBeNull();
    expect(fetchProgramSpec).not.toHaveBeenCalled();
  });

  it('offers nothing, and says so, when a read fails', async () => {
    jest.mocked(fetchProgramSpec).mockRejectedValue(new Error('API unavailable'));
    jest.mocked(fetchTrainingMaxes).mockResolvedValue([]);

    expect(await loadNonCycleResetBases([])).toBeNull();
    expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('program read failed'), expect.any(Error));
  });
});
