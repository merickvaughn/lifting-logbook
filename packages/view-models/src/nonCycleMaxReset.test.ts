import type { LiftRecordResponse } from '@lifting-logbook/types';
import { nonCycleMaxResets, type NonCycleResetBasis } from './nonCycleMaxReset';

// Finish workout on a non-cycle workout (#1719): which sets it reads, and what it offers.

const set = (id: string, lift: string, weight: number, reps: number, date = '2026-11-10'): LiftRecordResponse => ({
  id,
  program: 'non-cycle',
  macrocycleNum: 1,
  workoutNum: 3,
  date,
  lift,
  setNum: 1,
  weight,
  reps,
  notes: '',
});

const basis = (lift: string, over: Partial<NonCycleResetBasis> = {}): NonCycleResetBasis => ({
  lift,
  type: 'linear',
  target: 5,
  increment: 5,
  loadShare: 1,
  trainingMax: 300,
  added: true,
  planned: [],
  since: '2026-11-01',
  ...over,
});

describe('nonCycleMaxResets (#1719)', () => {
  it('offers a raise for a top set past the max, holding every set it read', () => {
    const rows = nonCycleMaxResets([set('s1', 'Squat', 315, 5), set('s2', 'Squat', 295, 5)], [basis('Squat')], []);
    expect(rows).toEqual([
      expect.objectContaining({ lift: 'Squat', currentMax: 300, proposedMax: 320, recordIds: ['s1', 's2'], readSets: [] }),
    ]);
  });

  it.each([
    ['a catalog id', 'back-squat', 'Squat'],
    ['another spelling than the program’s', 'Squat', 'Back Squat'],
    ['the program’s spelling of a name the set spells another way', 'Back Squat', 'Squat'],
  ])('finds the lift for a set stored under %s', (_case, stored, programName) => {
    const rows = nonCycleMaxResets([set('s1', stored, 315, 5)], [basis(programName)], []);
    expect(rows).toEqual([expect.objectContaining({ lift: programName, proposedMax: 320, recordIds: ['s1'] })]);
  });

  it('reads a set stored under a custom lift’s id as that lift', () => {
    const rows = nonCycleMaxResets(
      [set('c1', 'custom-lift-7', 115, 5)],
      [basis('Landmine Press', { trainingMax: 100 })],
      [{ id: 'custom-lift-7', name: 'Landmine Press' }],
    );
    expect(rows).toEqual([expect.objectContaining({ lift: 'Landmine Press', proposedMax: 120, recordIds: ['c1'] })]);
  });

  it('reads no set from before the day the max was last set', () => {
    const rows = nonCycleMaxResets(
      [set('old', 'Squat', 405, 5, '2024-03-02'), set('day', 'Squat', 315, 5, '2026-11-01')],
      [basis('Squat')],
      [],
    );
    expect(rows).toEqual([expect.objectContaining({ proposedMax: 320, recordIds: ['day'] })]);
  });

  it('offers nothing for a lighter top set, a held set, a complex set or a set with a modification', () => {
    const rows = nonCycleMaxResets(
      [
        set('light', 'Squat', 225, 8),
        { ...set('held', 'Squat', 400, 5), holdsMax: true },
        { ...set('cx', 'Squat', 400, 5), complex: 'Bear', complexRound: 1 },
        { ...set('mod', 'Squat', 400, 5), modifications: [{ id: 'paused', name: 'Paused' }] },
      ],
      [basis('Squat')],
      [],
    );
    expect(rows).toEqual([]);
  });

  it('offers nothing for a lift the program has no basis for', () => {
    expect(nonCycleMaxResets([set('r1', 'barbell-row', 400, 5)], [basis('Squat')], [])).toEqual([]);
  });
});
