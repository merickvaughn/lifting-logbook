import type { LiftingProgramSpecResponse, TrainingMaxResponse } from '@lifting-logbook/types';
import { readNonCycleMaxReset, type NonCycleMaxResetReader } from './nonCycleMaxReset';

// What Finish workout on a non-cycle workout reads its sets against (#1719), shared by web and
// mobile through an injected reader (#3265). The web's server action keeps its own tests too.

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

function reader(over: Partial<NonCycleMaxResetReader> = {}) {
  return {
    fetchUserSettings: jest.fn(async () => ({ activeProgram: '5-3-1', defaultProgression: null, defaultWeightIncrement: null })),
    fetchProgramSpec: jest.fn(async () => [row('Squat', 2, { reps: 3 }), row('Squat', 1), row('Bench Press', 1, { holdsMax: true })]),
    fetchTrainingMaxes: jest.fn(async () => [max('Squat', 300), max('Bench Press', 200)]),
    fetchCustomLifts: jest.fn(async () => []),
    fetchAllLiftMetadata: jest.fn(async () => []),
    ...over,
  };
}

describe('readNonCycleMaxReset (#3265)', () => {
  it("reads each lift from its first training-week row that moves its max, in the active program", async () => {
    const r = reader();
    const result = await readNonCycleMaxReset(r);

    expect(r.fetchProgramSpec).toHaveBeenCalledWith('5-3-1');
    expect(r.fetchTrainingMaxes).toHaveBeenCalledWith('5-3-1');
    // Bench Press's only row holds its max.
    expect(result).toEqual({
      program: '5-3-1',
      lifts: [
        {
          lift: 'Squat',
          type: 'linear',
          target: 5,
          increment: 5,
          loadShare: 1,
          trainingMax: 300,
          added: true,
          planned: [],
          since: '2026-11-01',
        },
      ],
      customLifts: [],
    });
  });

  it('reads a max kept in kg in lbs, and reads lift metadata only for a row naming no type', async () => {
    const r = reader({
      fetchProgramSpec: jest.fn(async () => [row('Bench Press', 1, { progression: 'double', repsLow: 8, reps: 10, increment: 2.5 })]),
      fetchTrainingMaxes: jest.fn(async () => [max('Bench Press', 100, 'kg')]),
    });
    const result = await readNonCycleMaxReset(r);
    expect(result?.lifts[0]).toMatchObject({ type: 'double', target: 10, increment: 2.5 });
    expect(result?.lifts[0]?.trainingMax).toBeCloseTo(220.46, 2);
    expect(r.fetchAllLiftMetadata).not.toHaveBeenCalled();

    await readNonCycleMaxReset(reader({ fetchAllLiftMetadata: r.fetchAllLiftMetadata }));
    expect(r.fetchAllLiftMetadata).toHaveBeenCalledTimes(1);
  });

  it('leaves out a bodyweight custom lift, and passes on each custom lift by id and name only', async () => {
    const r = reader({
      fetchProgramSpec: jest.fn(async () => [row('Ring Dip', 1, { progression: 'linear' })]),
      fetchTrainingMaxes: jest.fn(async () => [max('Ring Dip', 45)]),
      fetchCustomLifts: jest.fn(async () => [
        {
          id: 'custom-1',
          name: 'Ring Dip',
          classification: 'accessory' as const,
          movementProfile: { patterns: ['push' as const], jointActions: ['extension' as const], complexity: 'compound' as const },
          isBodyweightComponent: true,
          isCustom: true as const,
          createdAt: '2026-11-01T00:00:00.000Z',
        },
      ]),
    });
    expect(await readNonCycleMaxReset(r)).toEqual({ program: '5-3-1', lifts: [], customLifts: [{ id: 'custom-1', name: 'Ring Dip' }] });
  });

  it('offers nothing with no active program, reading nothing else', async () => {
    const r = reader({ fetchUserSettings: jest.fn(async () => ({ activeProgram: null, defaultProgression: null, defaultWeightIncrement: null })) });
    expect(await readNonCycleMaxReset(r)).toBeNull();
    expect(r.fetchProgramSpec).not.toHaveBeenCalled();
  });

  it('rejects when a read fails, for the app to report', async () => {
    const r = reader({ fetchTrainingMaxes: jest.fn(async () => Promise.reject(new Error('API unavailable'))) });
    await expect(readNonCycleMaxReset(r)).rejects.toThrow('API unavailable');
  });
});
