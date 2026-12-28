import { maxComplexRounds } from '@lifting-logbook/core';
import { COMPLEX_LIMITS } from '@lifting-logbook/types/values';
import type { BarbellComplexResponse, SavedGroupResponse } from '@lifting-logbook/types';
import {
  complexDraftOf,
  complexRequestOf,
  copyComplexDraftOf,
  describeComplexComponents,
  emptyComplexDraft,
  emptySavedGroupDraft,
  groupLiftOptions,
  groupSaveError,
  savedGroupDraftOf,
  savedGroupKindLabel,
  savedGroupRequestOf,
  storedLiftLabel,
  type ComplexDraft,
} from './groupsEditor';

const complex = (over: Partial<BarbellComplexResponse> = {}): BarbellComplexResponse =>
  ({
    id: 'c1',
    name: 'Bear',
    builtIn: false,
    components: [
      { lift: 'Deadlift', name: 'Deadlift', reps: 5 },
      { lift: 'Front Squat', name: 'Front Squat', reps: 3 },
    ],
    interval: null,
    trainingMax: null,
    ...over,
  }) as BarbellComplexResponse;

const draft = (over: Partial<ComplexDraft> = {}): ComplexDraft => ({
  ...emptyComplexDraft(),
  name: 'Bear',
  components: [
    { lift: 'Deadlift', name: '', reps: '5' },
    { lift: 'Front Squat', name: '', reps: '3' },
  ],
  ...over,
});

/** An error shaped as the API client's `ApiClientError` (packages/api-client): its name and status. */
const apiError = (status: number, message: string) => {
  const err = Object.assign(new Error(message), { status });
  err.name = 'ApiClientError';
  return err;
};

describe('groupLiftOptions and storedLiftLabel', () => {
  const custom = [
    { id: 'cl1', name: 'Zercher Hold' },
    { id: 'cl2', name: 'Old Thing', archived: true as const },
  ];

  it('offers catalog lifts by name, then live custom lifts by id, never a deleted one', () => {
    const options = groupLiftOptions(custom);
    expect(options).toContainEqual({ value: 'Deadlift', label: 'Deadlift' });
    expect(options[options.length - 1]).toEqual({ value: 'cl1', label: 'Zercher Hold' });
    expect(options.some((o) => o.value === 'cl2')).toBe(false);
  });

  it('marks a deleted custom lift and a stored lift that names nothing', () => {
    expect(storedLiftLabel('cl2', 'Old Thing', custom)).toBe('Old Thing (deleted)');
    expect(storedLiftLabel('gone-id', 'Gone Lift', custom)).toBe('Gone Lift (no longer a lift)');
    expect(storedLiftLabel('cl1', 'stale', custom)).toBe('Zercher Hold');
  });
});

describe('groupSaveError', () => {
  it('says an edited one was deleted elsewhere on a 404, and asks to drop it', () => {
    expect(groupSaveError(apiError(404, 'Not found'), 'complex', true)).toEqual({
      message: 'That complex was deleted elsewhere, so it wasn’t saved.',
      gone: true,
    });
  });

  it('a 404 on a create is a plain failure', () => {
    expect(groupSaveError(apiError(404, 'Not found'), 'group', false)).toEqual({
      message: 'Couldn’t save the group. Try again.',
      gone: false,
    });
  });

  it('never shows the text of an error that isn’t the API client’s, even one with a 400 status', () => {
    const other = Object.assign(new Error('socket hang up at 10.0.0.1'), { status: 400 });
    expect(groupSaveError(other, 'group', false).message).toBe('Couldn’t save the group. Try again.');
    expect(groupSaveError(Object.assign(new Error('x'), { status: 404 }), 'group', true).gone).toBe(false);
  });

  it('passes on the API’s own refusal and hides anything else', () => {
    expect(groupSaveError(apiError(400, 'Too many lifts.'), 'group', true).message).toBe('Too many lifts.');
    expect(groupSaveError(new TypeError('fetch failed'), 'complex', true).message).toBe(
      'Couldn’t save the complex. Try again.',
    );
  });
});

describe('complexes', () => {
  it('drafts a saved complex as typed strings, with its timing and max', () => {
    const d = complexDraftOf(
      complex({ interval: { workSeconds: 40, restSeconds: 20, rounds: 8 }, trainingMax: 135 }),
    );
    expect(d).toMatchObject({
      id: 'c1',
      timed: true,
      wasTimed: true,
      timing: { workSeconds: '40', restSeconds: '20', rounds: '8' },
      trainingMax: '135',
      hadMax: true,
    });
    expect(d.components[1]).toEqual({ lift: 'Front Squat', name: 'Front Squat', reps: '3' });
  });

  it('names a copy of a built-in one with the first free "(copy n)", ignoring case', () => {
    const builtIn = complex({ id: 'b1', name: 'Bear', builtIn: true });
    expect(copyComplexDraftOf(builtIn, []).name).toBe('Bear (copy)');
    const own = [complex({ name: 'bear (COPY)' }), complex({ name: 'Bear (copy 2)' })];
    const copy = copyComplexDraftOf(builtIn, own);
    expect(copy).toMatchObject({ id: null, name: 'Bear (copy 3)' });
    expect(copy.components).toHaveLength(2);
  });

  it('describes its lifts in order', () => {
    expect(describeComplexComponents(complex().components)).toBe('Deadlift × 5 → Front Squat × 3');
  });

  it('sends no timing or max for a complex that had none', () => {
    expect(complexRequestOf(draft())).toEqual({
      name: 'Bear',
      components: [
        { lift: 'Deadlift', reps: 5 },
        { lift: 'Front Squat', reps: 3 },
      ],
    });
  });

  it('sends null to clear timing and a max the saved complex had', () => {
    expect(complexRequestOf(draft({ wasTimed: true, hadMax: true }))).toMatchObject({ interval: null, trainingMax: null });
  });

  it('points at the first field to fix', () => {
    expect(complexRequestOf(draft({ name: '  ' }))).toEqual({ message: 'Give the complex a name.', field: 'name' });
    expect(complexRequestOf(draft({ components: [{ lift: '', name: '', reps: '5' }] }))).toMatchObject({ field: 'lift-0' });
    expect(complexRequestOf(draft({ components: [{ lift: 'Deadlift', name: '', reps: '2.5' }] }))).toMatchObject({
      field: 'reps-0',
    });
    expect(complexRequestOf(draft({ trainingMax: '0' }))).toMatchObject({ field: 'trainingMax' });
  });

  it('bounds rounds by how many lifts take a set number each', () => {
    const boundFor = (lifts: number) => Math.min(COMPLEX_LIMITS.MAX_ROUNDS, maxComplexRounds(lifts));
    // More lifts leave room for fewer rounds, so a count allowed for two lifts is refused for four.
    expect(boundFor(4)).toBeLessThan(boundFor(2));
    const rounds = String(boundFor(2));
    const timing = { workSeconds: '60', restSeconds: '30', rounds };
    expect(complexRequestOf(draft({ timed: true, timing }))).toMatchObject({
      interval: { workSeconds: 60, restSeconds: 30, rounds: boundFor(2) },
    });
    const fourLifts = ['Deadlift', 'Front Squat', 'Back Squat', 'Push Press'].map((lift) => ({ lift, name: '', reps: '1' }));
    expect(complexRequestOf(draft({ components: fourLifts, timed: true, timing }))).toEqual({
      message: `Rounds, at most must be a whole number from 1 to ${boundFor(4)}.`,
      field: 'rounds',
    });
  });

  it('gives each new draft its own rows', () => {
    const a = emptyComplexDraft();
    expect(a.components[0]).not.toBe(a.components[1]);
    expect(emptyComplexDraft().components[0]).not.toBe(a.components[0]);
    expect(emptySavedGroupDraft().lifts[0]).not.toBe(emptySavedGroupDraft().lifts[0]);
  });

  it('refuses a max above the limit', () => {
    expect(complexRequestOf(draft({ trainingMax: String(COMPLEX_LIMITS.MAX_TRAINING_MAX + 1) }))).toMatchObject({
      field: 'trainingMax',
    });
  });
});

describe('saved groups', () => {
  const group: SavedGroupResponse = {
    id: 'g1',
    name: 'Arms',
    lifts: [
      { lift: 'Barbell Curl', name: 'Barbell Curl' },
      { lift: 'Skull Crusher', name: 'Skull Crusher' },
    ],
  } as SavedGroupResponse;

  it('labels two lifts a superset and three a circuit', () => {
    expect(savedGroupKindLabel(2)).toBe('Superset');
    expect(savedGroupKindLabel(3)).toBe('Circuit');
  });

  it('drafts a saved group without sharing its lift objects', () => {
    const d = savedGroupDraftOf(group);
    expect(d).toEqual({ id: 'g1', name: 'Arms', lifts: group.lifts });
    expect(d.lifts[0]).not.toBe(group.lifts[0]);
  });

  it('turns a full draft into a request', () => {
    expect(savedGroupRequestOf(savedGroupDraftOf(group), [])).toEqual({
      name: 'Arms',
      lifts: ['Barbell Curl', 'Skull Crusher'],
    });
  });

  it('points at the name, an unchosen lift, then a repeated one', () => {
    expect(savedGroupRequestOf(emptySavedGroupDraft(), [])).toEqual({ message: 'Give the group a name.', field: 'name' });
    expect(savedGroupRequestOf({ ...emptySavedGroupDraft(), name: 'A' }, [])).toMatchObject({ field: 'lift-0' });
    const repeated = savedGroupRequestOf(
      {
        id: null,
        name: 'A',
        lifts: [
          { lift: 'Deadlift', name: '' },
          { lift: 'Deadlift', name: '' },
        ],
      },
      [],
    );
    expect(repeated).toMatchObject({ field: 'lift-1' });
  });

  it('names a repeated custom lift by its name, and a repeated stale lift as the API showed it', () => {
    const custom = [{ id: 'cl1', name: 'Zercher Hold' }];
    const twice = (lift: string, name: string) => ({
      id: null,
      name: 'A',
      lifts: [
        { lift, name },
        { lift, name },
      ],
    });
    const byCustom = savedGroupRequestOf(twice('cl1', ''), custom);
    expect('message' in byCustom && byCustom.message).toMatch(/Zercher Hold/);
    expect('message' in byCustom && byCustom.message).not.toMatch(/cl1/);
    const byStale = savedGroupRequestOf(twice('gone-id', 'Old Press'), custom);
    expect('message' in byStale && byStale.message).toMatch(/Old Press/);
    expect('message' in byStale && byStale.message).not.toMatch(/gone-id/);
  });
});
