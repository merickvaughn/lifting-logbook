import type { StageEntries } from '@lifting-logbook/view-models';
import { buildDayEditsKey, readDayEdits, writeDayEdits } from '@/lib/workoutDayEdits';
import {
  buildComplexDraftKey,
  buildDraftKey,
  buildModificationsDraftKey,
  clearDraft,
  clearLiftDrafts,
  clearWorkoutDrafts,
  readAmountsDraft,
  readDraft,
  readModificationsDraft,
  readStagesDraft,
  writeAmountsDraft,
  writeDraft,
  writeModificationsDraft,
  writeStagesDraft,
} from './workoutDraftStorage';

const STAGES: StageEntries = {
  setStyle: 'drop',
  stages: [{ id: 1, weight: '190', reps: '6' }],
};

beforeEach(() => {
  window.localStorage.clear();
  jest.restoreAllMocks();
});

it('clears one workout’s drafts, by id and by number, and no other workout’s (#1894)', () => {
  const draft = { weight: '140', reps: '', notes: '' };
  const workout = { program: 'non-cycle', macrocycleNum: 1, macrocycleId: 'mc-1', workoutNum: 7 };
  const mine = [
    buildDraftKey('non-cycle', 1, 7, 'Bench Press', 2, undefined, 'mc-1'),
    buildDraftKey('non-cycle', 1, 7, 'Bench Press', 2),
    buildModificationsDraftKey('non-cycle', 1, 7, 'Bench Press', undefined, 'mc-1'),
    buildComplexDraftKey(workout, 0),
  ];
  const others = [
    buildDraftKey('non-cycle', 1, 70, 'Bench Press', 2, undefined, 'mc-1'),
    buildDraftKey('non-cycle', 1, 7, 'Bench Press', 2, undefined, 'mc-2'),
    buildDraftKey('5-3-1', 1, 7, 'Bench Press', 2),
  ];
  for (const key of [...mine, ...others]) writeDraft(key, draft);
  window.localStorage.setItem('theme', 'navy');

  clearWorkoutDrafts(workout);

  for (const key of mine) expect(window.localStorage.getItem(key)).toBeNull();
  for (const key of others) expect(readDraft(key)).toEqual(draft);
  expect(window.localStorage.getItem('theme')).toBe('navy');
});

it('clears a lift’s drafts, stages, toggles and amounts, by id and by number, and no other lift’s (#2293)', () => {
  const workout = { program: '5-3-1', macrocycleNum: 2, macrocycleId: 'mc-a', workoutNum: 3 };
  for (const lift of ['Back Squat', 'Deadlift']) {
    for (const id of ['mc-a', undefined]) {
      const set = buildDraftKey('5-3-1', 2, 3, lift, 1, undefined, id);
      const toggles = buildModificationsDraftKey('5-3-1', 2, 3, lift, undefined, id);
      writeDraft(set, { weight: '225', reps: '5', notes: '' });
      writeStagesDraft(set, STAGES);
      writeModificationsDraft(toggles, ['m-vest']);
      writeAmountsDraft(toggles, { 'm-vest': '25' });
    }
  }
  expect(window.localStorage).toHaveLength(16);

  clearLiftDrafts(workout, { lift: 'Back Squat', workingSets: [{ setNum: 1, totalLoad: 225, reps: 5, amrap: false }] });

  const left = Object.keys(window.localStorage);
  expect(left).toHaveLength(8);
  expect(left.filter((key) => key.includes('Back Squat'))).toEqual([]);
});

it('builds a namespaced key from program/macrocycle/workout/lift/set', () => {
  expect(buildDraftKey('5-3-1', 2, 3, 'Back Squat', 1)).toBe('workout-draft:5-3-1:2:3:Back Squat:1');
});

it('round-trips a draft through write then read', () => {
  writeDraft('k', { weight: '225', reps: '5', notes: 'felt heavy' });
  expect(readDraft('k')).toEqual({ weight: '225', reps: '5', notes: 'felt heavy' });
});

it('clearDraft removes a previously written draft', () => {
  writeDraft('k', { weight: '225', reps: '5', notes: '' });
  clearDraft('k');
  expect(readDraft('k')).toBeNull();
});

it('readDraft returns null when no draft has been written for the key', () => {
  expect(readDraft('never-written')).toBeNull();
});

it('readDraft returns null for corrupted JSON instead of throwing', () => {
  window.localStorage.setItem('bad-json', 'not-json{{{');
  expect(readDraft('bad-json')).toBeNull();
});

it('readDraft returns null for well-formed JSON with the wrong shape', () => {
  // weight is a number, not a string, and reps/notes are missing entirely.
  window.localStorage.setItem('bad-shape', JSON.stringify({ weight: 225 }));
  expect(readDraft('bad-shape')).toBeNull();
});

it('writeDraft silently no-ops when localStorage.setItem throws (e.g. quota exceeded)', () => {
  jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
  });
  expect(() => writeDraft('k', { weight: '1', reps: '1', notes: '' })).not.toThrow();
});

it('readDraft silently returns null when localStorage.getItem throws', () => {
  jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
    throw new DOMException('The operation is insecure.', 'SecurityError');
  });
  expect(readDraft('k')).toBeNull();
});

it('clearDraft silently no-ops when localStorage.removeItem throws', () => {
  jest.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
    throw new DOMException('The operation is insecure.', 'SecurityError');
  });
  expect(() => clearDraft('k')).not.toThrow();
});

// The SSR guard (typeof window === 'undefined') is not exercised here: jsdom always
// defines `window`, and reliably faking its absence needs a suppression-policy-flagged
// cast on the delete. It's implicitly proven correct on every production server
// render — if it were broken, apps/web's workout page couldn't render at all.

describe('drafts keyed by the macrocycle id (#1198)', () => {
  it('keys by id and workout, without the program or number', () => {
    expect(buildDraftKey('5-3-1', 2, 3, 'Back Squat', 1, undefined, 'mc-a')).toBe('workout-draft:id:mc-a:3:Back Squat:1');
    expect(buildDraftKey('5-3-1', 9, 3, 'Back Squat', 1, undefined, 'mc-a')).toBe(
      buildDraftKey('5-3-1', 2, 3, 'Back Squat', 1, undefined, 'mc-a'),
    );
  });

  it('moves a draft saved under the number key to the id key on first read', () => {
    const legacy = buildDraftKey('5-3-1', 2, 3, 'Back Squat', 1);
    const keyed = buildDraftKey('5-3-1', 2, 3, 'Back Squat', 1, undefined, 'mc-a');
    writeDraft(legacy, { weight: '225', reps: '5', notes: '' });

    expect(readDraft(keyed, legacy)).toEqual({ weight: '225', reps: '5', notes: '' });
    expect(window.localStorage.getItem(legacy)).toBeNull();
    expect(readDraft(keyed)).toEqual({ weight: '225', reps: '5', notes: '' });
    // Another macrocycle's id key doesn't see the moved draft.
    expect(readDraft(buildDraftKey('5-3-1', 2, 3, 'Back Squat', 1, undefined, 'mc-b'))).toBeNull();
  });

  it('moves typed stages and amounts the same way (#2293)', () => {
    writeStagesDraft('legacy', STAGES);
    writeAmountsDraft('legacy', { 'm-vest': '25' });

    const MOVED = { ...STAGES, stages: [expect.objectContaining({ weight: '190', reps: '6' })] };
    expect(readStagesDraft('keyed', 'legacy')).toEqual(MOVED);
    expect(readAmountsDraft('keyed', 'legacy')).toEqual({ 'm-vest': '25' });
    expect([readStagesDraft('legacy'), readAmountsDraft('legacy')]).toEqual([null, null]);
    expect([readStagesDraft('keyed'), readAmountsDraft('keyed')]).toEqual([MOVED, { 'm-vest': '25' }]);
  });

  it('prefers a draft already under the id key and leaves the legacy one alone', () => {
    writeDraft('legacy', { weight: '1', reps: '1', notes: '' });
    writeDraft('keyed', { weight: '2', reps: '2', notes: '' });
    expect(readDraft('keyed', 'legacy')?.weight).toBe('2');
    expect(window.localStorage.getItem('legacy')).not.toBeNull();
  });
});

describe('modification toggles (#1152)', () => {
  it('round-trips the ids under a key apart from any set draft', () => {
    const key = buildModificationsDraftKey('5-3-1', 2, 3, 'Back Squat', 2, 'mc-a');
    writeModificationsDraft(key, ['m-paused']);
    expect(readModificationsDraft(key)).toEqual(['m-paused']);
    expect(key).not.toBe(buildDraftKey('5-3-1', 2, 3, 'Back Squat', 0, 2, 'mc-a'));
  });

  it('readModificationsDraft returns null for corrupted JSON instead of throwing', () => {
    window.localStorage.setItem('bad-mods', 'not-json{{{');
    expect(readModificationsDraft('bad-mods')).toBeNull();
  });

  it('readModificationsDraft returns null for well-formed JSON with the wrong shape', () => {
    window.localStorage.setItem('obj-mods', JSON.stringify({ ids: ['m-paused'] }));
    window.localStorage.setItem('num-mods', JSON.stringify(['m-paused', 7]));
    expect(readModificationsDraft('obj-mods')).toBeNull();
    expect(readModificationsDraft('num-mods')).toBeNull();
  });
});

describe("a workout's day edits (#1579)", () => {
  const NONE = { added: {}, dropped: [] };

  it('keys them by workout, by macrocycle id when there is one', () => {
    expect(buildDayEditsKey('5-3-1', 2, 3)).toBe('workout-draft:5-3-1:2:3:day-edits');
    expect(buildDayEditsKey('5-3-1', 2, 3, 'mc-a')).toBe('workout-draft:id:mc-a:3:day-edits');
  });

  it('round-trips through write then read', () => {
    const edits = { added: { 'Back Squat': [{ setNum: 4, totalLoad: 225, reps: 5 }] }, dropped: ['Back Squat-3'] };
    writeDayEdits('day', edits);
    expect(readDayEdits('day')).toEqual(edits);
  });

  it('reads as none when absent, corrupted, or the wrong shape', () => {
    window.localStorage.setItem('bad', 'not-json{{{');
    window.localStorage.setItem('no-dropped', JSON.stringify({ added: {} }));
    window.localStorage.setItem('bad-set', JSON.stringify({ added: { Squat: [{ setNum: '4' }] }, dropped: [] }));
    window.localStorage.setItem('bad-key', JSON.stringify({ added: {}, dropped: [3] }));
    for (const key of ['absent', 'bad', 'no-dropped', 'bad-set', 'bad-key']) {
      expect(readDayEdits(key)).toEqual(NONE);
    }
  });

  it('keeps the sets an answered max reset read, and drops an unreadable list of them alone (#1608)', () => {
    writeDayEdits('answered', { ...NONE, answered: ['rec-1', 'rec-2'] });
    expect(readDayEdits('answered')).toEqual({ ...NONE, answered: ['rec-1', 'rec-2'] });
    window.localStorage.setItem('bad-answered', JSON.stringify({ added: {}, dropped: ['Squat-3'], answered: [1] }));
    expect(readDayEdits('bad-answered')).toEqual({ added: {}, dropped: ['Squat-3'] });
  });

  it("keeps this workout's pairings, and drops an unreadable list of them alone (#1744)", () => {
    const pairings = [{ label: 'A', members: [{ lift: 'Bench Press' }, { lift: 'Squat', occurrence: 1 }] }];
    writeDayEdits('paired', { ...NONE, pairings });
    expect(readDayEdits('paired')).toEqual({ ...NONE, pairings });
    window.localStorage.setItem('bad-pairing', JSON.stringify({ ...NONE, pairings: [{ label: 'A', members: [{ lift: 3 }] }] }));
    expect(readDayEdits('bad-pairing')).toEqual(NONE);
  });
});
