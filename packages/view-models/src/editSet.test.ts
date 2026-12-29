import type { LiftRecordResponse, MacrocycleSummaryResponse } from '@lifting-logbook/types';
import { NON_CYCLE_PROGRAM } from '@lifting-logbook/types/values';
import {
  bodyWeightIncludedHint,
  deleteSetFailureMessage,
  editableMacrocycles,
  editMacrocycleId,
  editSetChanges,
  editSetName,
  editSetStartingWeight,
  editSetWeightLabel,
  lockedWeightHint,
  saveSetFailureMessage,
  setWeightLocked,
} from './history';

function record(over: Partial<LiftRecordResponse> = {}): LiftRecordResponse {
  return {
    id: 'r1',
    program: '5-3-1',
    macrocycleNum: 1,
    workoutNum: 1,
    date: '2026-01-01',
    lift: 'Squat',
    setNum: 1,
    weight: 200,
    reps: 5,
    amrap: false,
    notes: '',
    ...over,
  } as LiftRecordResponse;
}

function macrocycle(over: Partial<MacrocycleSummaryResponse>): MacrocycleSummaryResponse {
  return { id: 'm1', macrocycleNum: 1, origin: 'live', status: 'active', current: true, startDate: '2026-01-01', ...over } as MacrocycleSummaryResponse;
}

describe('editable macrocycles', () => {
  const editable = editableMacrocycles([
    macrocycle({ id: 'm1', macrocycleNum: 1, origin: 'imported' }),
    macrocycle({ id: 'm2', macrocycleNum: 2, origin: 'legacy' }),
    macrocycle({ id: 'm3', macrocycleNum: 3, origin: 'live' }),
  ]);

  it('names a live or legacy macrocycle and leaves out an imported one', () => {
    expect(editMacrocycleId(record({ macrocycleNum: 3 }), editable)).toBe('m3');
    expect(editMacrocycleId(record({ macrocycleNum: 2 }), editable)).toBe('m2');
    expect(editMacrocycleId(record({ macrocycleNum: 1 }), editable)).toBeUndefined();
  });

  it('offers no edit for a non-cycle set, which is edited on its own page', () => {
    expect(editMacrocycleId(record({ program: NON_CYCLE_PROGRAM, macrocycleNum: 3 }), editable)).toBeUndefined();
  });
});

describe('the weight lock', () => {
  it('locks a complex round and a staged set, each with its own hint', () => {
    expect(setWeightLocked(record({ complex: 'Clean complex' }))).toBe(true);
    expect(lockedWeightHint(record({ complex: 'Clean complex' }))).toMatch(/complex round/);
    const staged = record({ stages: [{ weight: 150, reps: 3 }] } as Partial<LiftRecordResponse>);
    expect(setWeightLocked(staged)).toBe(true);
    expect(lockedWeightHint(staged)).toMatch(/stages/);
    expect(lockedWeightHint(record())).toBeNull();
  });

  it('sends no weight for a locked set even when the field was changed', () => {
    const outcome = editSetChanges(record({ complex: 'C' }), { weight: '999', reps: '5', notes: '' }, 'lbs');
    expect(outcome).toEqual({ ok: true, changes: { reps: 5, notes: '' } });
  });
});

describe('editSetChanges', () => {
  it('leaves an unchanged weight out, so a kg round trip does not rewrite it', () => {
    const set = record({ weight: 225 });
    const shown = editSetStartingWeight(set, 'kg');
    expect(editSetChanges(set, { weight: shown, reps: '3', notes: 'easy' }, 'kg')).toEqual({
      ok: true,
      changes: { reps: 3, notes: 'easy' },
    });
  });

  it('sends a changed weight in lbs', () => {
    expect(editSetChanges(record(), { weight: '210', reps: '5', notes: '' }, 'lbs')).toEqual({
      ok: true,
      changes: { weight: 210, reps: 5, notes: '' },
    });
  });

  it('refuses an empty or negative weight and reps below 1 or not whole', () => {
    expect(editSetChanges(record(), { weight: '', reps: '5', notes: '' }, 'lbs')).toMatchObject({ ok: false, field: 'weight' });
    expect(editSetChanges(record(), { weight: '-5', reps: '5', notes: '' }, 'lbs')).toMatchObject({ ok: false, field: 'weight' });
    expect(editSetChanges(record(), { weight: '200', reps: '0', notes: '' }, 'lbs')).toEqual({
      ok: false,
      field: 'reps',
      message: 'Enter reps as a whole number of 1 or more.',
    });
    expect(editSetChanges(record(), { weight: '200', reps: '2.5', notes: '' }, 'lbs')).toMatchObject({ ok: false, field: 'reps' });
    expect(editSetChanges(record(), { weight: '200', reps: '', notes: '' }, 'lbs')).toMatchObject({ ok: false, field: 'reps' });
  });

  describe('a bodyweight lift logged as added load', () => {
    const dip = record({ lift: 'Dip', weight: 25, loggedBodyWeight: 180 } as Partial<LiftRecordResponse>);

    it('is edited as its total and saved as the load added', () => {
      expect(editSetStartingWeight(dip, 'lbs')).toBe('205');
      expect(editSetWeightLabel(dip, 'lbs')).toBe('Total weight (lbs)');
      expect(bodyWeightIncludedHint(dip, 'lbs')).toMatch(/180 lbs body weight/);
      expect(editSetChanges(dip, { weight: '215', reps: '8', notes: '' }, 'lbs')).toEqual({
        ok: true,
        changes: { weight: 35, reps: 8, notes: '' },
      });
    });

    it('refuses a total below the body weight it was logged with', () => {
      expect(editSetChanges(dip, { weight: '150', reps: '8', notes: '' }, 'lbs')).toMatchObject({
        ok: false,
        field: 'weight',
        message: expect.stringMatching(/at least the 180 lbs body weight/),
      });
    });
  });

  it('labels an ordinary set’s weight without "Total" and gives it no body-weight hint', () => {
    expect(editSetWeightLabel(record(), 'kg')).toBe('Weight (kg)');
    expect(bodyWeightIncludedHint(record(), 'kg')).toBeNull();
  });
});

describe('editSetName', () => {
  it('names the lift, date, weight and reps', () => {
    expect(editSetName('Squat', record(), 'lbs')).toBe('Squat set of 2026-01-01 (200 lbs × 5)');
  });
});

describe('failure messages', () => {
  it('shows a 400’s own message, which says what is wrong with the set', () => {
    expect(saveSetFailureMessage({ status: 400, message: 'Weight is too high.' })).toBe('Weight is too high.');
  });

  it('shows the message of a refusal written for the lifter', () => {
    const readOnly = { status: 409, code: 'macrocycle-read-only', message: 'Undo the import to change it.' };
    expect(saveSetFailureMessage(readOnly)).toBe('Undo the import to change it.');
    expect(deleteSetFailureMessage(readOnly)).toBe('Undo the import to change it.');
    expect(deleteSetFailureMessage({ status: 409, code: 'macrocycle-moved', message: 'Moved.' })).toBe('Moved.');
  });

  it('falls back for anything else, a 400 on delete included', () => {
    expect(saveSetFailureMessage(new TypeError('Network request failed'))).toBe('Saving the set failed. Try again in a moment.');
    expect(saveSetFailureMessage({ status: 500, message: 'boom' })).toBe('Saving the set failed. Try again in a moment.');
    expect(deleteSetFailureMessage({ status: 400, message: 'bad' })).toBe('Deleting the set failed. Try again in a moment.');
    expect(deleteSetFailureMessage(null)).toBe('Deleting the set failed. Try again in a moment.');
  });
});
