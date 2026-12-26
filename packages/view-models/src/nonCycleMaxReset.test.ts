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

  it.each([
    ['its id', 'custom-lift-7'],
    ['its name', 'Landmine Press'],
  ])('reads a set stored under %s against a program row that stores a custom lift’s id (#1750)', (_case, stored) => {
    const rows = nonCycleMaxResets(
      [set('c1', stored, 115, 5)],
      [basis('custom-lift-7', { trainingMax: 100 })],
      [{ id: 'custom-lift-7', name: 'Landmine Press' }],
    );
    expect(rows).toEqual([expect.objectContaining({ lift: 'custom-lift-7', proposedMax: 120, recordIds: ['c1'] })]);
  });

  it('reads no set from before the day the max was last set', () => {
    const rows = nonCycleMaxResets(
      [set('old', 'Squat', 405, 5, '2024-03-02'), set('day', 'Squat', 315, 5, '2026-11-01')],
      [basis('Squat')],
      [],
    );
    expect(rows).toEqual([expect.objectContaining({ proposedMax: 320, recordIds: ['day'] })]);
  });

  it('reads a set dated the day before the max’s UTC day, which can be the same evening west of UTC', () => {
    const rows = nonCycleMaxResets(
      [set('before', 'Squat', 405, 5, '2026-10-31'), set('evening', 'Squat', 315, 5, '2026-11-01')],
      [basis('Squat', { since: '2026-11-02' })],
      [],
    );
    expect(rows).toEqual([expect.objectContaining({ proposedMax: 320, recordIds: ['evening'] })]);
  });

  it('sets no date limit for a max date the API wouldn’t write, rather than throw', () => {
    const rows = nonCycleMaxResets([set('s1', 'Squat', 315, 5, '2024-03-02')], [basis('Squat', { since: '+010000-01-01' })], []);
    expect(rows).toEqual([expect.objectContaining({ proposedMax: 320, recordIds: ['s1'] })]);
  });

  it('doesn’t choose between two of the program’s lifts another spelling could mean', () => {
    const bases = [basis('Lateral Raises', { trainingMax: 20 }), basis('Lateral Raise', { trainingMax: 20 })];
    expect(nonCycleMaxResets([set('r1', 'Lat Raise', 30, 5)], bases, [])).toEqual([]);
    // Nor a set imported under the catalog id they share.
    expect(nonCycleMaxResets([set('r3', 'lateral-raise', 30, 5)], bases, [])).toEqual([]);
    // The program's own spelling still finds its lift.
    expect(nonCycleMaxResets([set('r2', 'Lateral Raise', 30, 5)], bases, [])).toEqual([
      expect.objectContaining({ lift: 'Lateral Raise', recordIds: ['r2'] }),
    ]);
  });

  it('reads a custom lift’s set only against a lift of its own name, not the catalog lift it resembles', () => {
    const custom = [{ id: 'custom-lift-3', name: 'Squat' }];
    const bases = [basis('Back Squat')];
    expect(nonCycleMaxResets([set('n1', 'Squat', 315, 5), set('i1', 'custom-lift-3', 315, 5)], bases, custom)).toEqual([]);
    expect(nonCycleMaxResets([set('n2', 'custom-lift-3', 315, 5)], [basis('Squat')], custom)).toEqual([
      expect.objectContaining({ lift: 'Squat', recordIds: ['n2'] }),
    ]);
    // Nor does a catalog lift's set find the program's custom lift named like it.
    expect(nonCycleMaxResets([set('c3', 'Back Squat', 315, 5), set('c4', 'back-squat', 315, 5)], [basis('Squat')], custom)).toEqual([]);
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
