import { ApiClientError } from '@lifting-logbook/api-client';
import { buildLiftRecordId } from '@lifting-logbook/core';
import type { CreateLiftRecordRequest, LiftRecordResponse } from '@lifting-logbook/types';
import {
  deleteQueued,
  discardQueued,
  editQueued,
  isQueuedFor,
  isResendable,
  keptDeleteWaits,
  keptOnDevice,
  queueChange,
  queuedChangesByRecord,
  queueSet,
  queuedIdOf,
  queuedLoggedSet,
  queuedRecordId,
  readOutbox,
  sendQueued,
  sendsInProgress,
  SET_GONE_DELETE_MESSAGE,
  SET_GONE_MESSAGE,
  setOutboxOwner,
  subscribeOutbox,
  type OutboxEvent,
  type OutboxWrites,
  type QueuedSet,
} from '../setOutbox';

// spec: requirement-251, requirement-274

const REQUEST: CreateLiftRecordRequest = {
  program: '5-3-1',
  macrocycleNum: 1,
  workoutNum: 2,
  date: '2026-12-23',
  lift: 'Back Squat',
  setNum: 1,
  weight: 225,
  reps: 5,
  plannedWeight: 225,
};

function stored(id: string, request: CreateLiftRecordRequest = REQUEST): LiftRecordResponse {
  const { program, macrocycleNum, workoutNum, lift, setNum, weight, reps } = request;
  return { id, program, macrocycleNum, workoutNum, date: '2026-12-23', lift, setNum, weight, reps, notes: '' };
}

/** Writes that store each set as `rec-<setNum>`, recording what was sent. */
function fakeWrites() {
  const writes = {
    create: jest.fn(async (q: QueuedSet) => stored(`rec-${q.request.setNum}`, q.request)),
    update: jest.fn(async (q: QueuedSet, recordId: string, changes: { weight?: number }) => ({
      ...stored(recordId, q.request),
      ...(changes.weight !== undefined && { weight: changes.weight }),
    })),
    remove: jest.fn(async (_q: QueuedSet, _recordId: string) => undefined),
  };
  return writes satisfies OutboxWrites;
}

const reports = { refusal: (err: unknown) => (err instanceof Error ? err.message : 'refused') };

let keys = 0;

function queue(request: CreateLiftRecordRequest = REQUEST): QueuedSet {
  const queued = queueSet({ id: `key-${++keys}`, program: '5-3-1', macrocycleId: 'mc-a', request });
  if (!queued) throw new Error('not queued');
  return queued;
}

beforeEach(() => {
  window.localStorage.clear();
  setOutboxOwner('user-a');
});

describe('isResendable (#2878)', () => {
  it.each([
    ['no connection', new TypeError('Failed to fetch')],
    ['a timeout', new DOMException('signal timed out', 'TimeoutError')],
    ['a 500', new ApiClientError('boom', 500)],
    ['a 503', new ApiClientError('down', 503)],
    ['an expired session', new ApiClientError('unauthorized', 401)],
    ['a 408', new ApiClientError('slow', 408)],
    ['a 429', new ApiClientError('busy', 429)],
    ['the same key still being worked on', new ApiClientError('busy', 409, 'idempotency-key-in-use')],
    ['an import holding the macrocycle', new ApiClientError('busy', 409, 'import-in-progress')],
    ['another write to the macrocycle', new ApiClientError('busy', 409, 'macrocycle-busy')],
  ])('sends %s again', (_, err) => {
    expect(isResendable(err)).toBe(true);
  });

  it.each([
    ['a 400', new ApiClientError('bad', 400)],
    ['a duplicate 409', new ApiClientError('duplicate', 409)],
    ['a read-only macrocycle', new ApiClientError('read only', 409, 'macrocycle-read-only')],
    ['a 404', new ApiClientError('gone', 404, 'macrocycle-not-found')],
  ])('treats %s as a refusal', (_, err) => {
    expect(isResendable(err)).toBe(false);
  });
});

describe('the queue (#2878)', () => {
  it('keeps a queued set in localStorage under the signed-in user, where a reload finds it', () => {
    const queued = queue();
    expect(JSON.parse(window.localStorage.getItem('set-outbox:v1:user-a') ?? '[]')).toEqual([queued]);
    expect(readOutbox()).toEqual([queued]);
  });

  it('keeps each user’s sets apart on a shared device', () => {
    queue();
    setOutboxOwner('user-b');
    expect(readOutbox()).toEqual([]);
    setOutboxOwner('user-a');
    expect(readOutbox()).toHaveLength(1);
  });

  it('queues a set under the key its first send carried', () => {
    expect(queueSet({ id: 'key-first', program: '5-3-1', request: REQUEST })?.id).toBe('key-first');
  });

  it('returns null, and changes nothing, when storage refuses the set', () => {
    const setItem = jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });
    expect(queueSet({ id: 'key-full', program: '5-3-1', request: REQUEST })).toBeNull();
    setItem.mockRestore();
    expect(readOutbox()).toEqual([]);
  });

  it('reads a list that is not ours as empty', () => {
    window.localStorage.setItem('set-outbox:v1:user-a', '{"not":"a list"}');
    expect(readOutbox()).toEqual([]);
    window.localStorage.setItem('set-outbox:v1:user-a', '[{"id":1}]');
    expect(readOutbox()).toEqual([]);
  });

  it('shows a queued set under an id the logger can tell apart, with its values and modifications', () => {
    const queued = queueSet({
      id: 'key-m',
      program: '5-3-1',
      request: { ...REQUEST, notes: 'felt fast', modifications: ['m1'] },
      modifications: [{ id: 'm1', name: 'Paused' }],
    });
    if (!queued) throw new Error('not queued');
    const set = queuedLoggedSet(queued);
    expect(queuedIdOf(set.id)).toBe(queued.id);
    expect(queuedIdOf('rec-1')).toBeNull();
    expect(set).toEqual(
      expect.objectContaining({ weight: 225, reps: 5, notes: 'felt fast', plannedWeight: 225, modifications: [{ id: 'm1', name: 'Paused' }] }),
    );
  });

  it('keeps an edit apart from the set as logged, and shows the set as edited', () => {
    const queued = queue({ ...REQUEST, notes: 'x', modifications: ['m1', 'm2'], modificationAmounts: { m1: 2, m2: 3 } });
    const edited = editQueued(queued.id, { weight: 230, reps: 4, notes: undefined, modifications: ['m2'] }, [
      { id: 'm2', name: 'Belt' },
    ]);
    if (!edited) throw new Error('not edited');
    // What the key was first sent with doesn't change.
    expect(edited.request).toEqual(queued.request);
    expect(edited.edit).toEqual({ weight: 230, reps: 4, notes: '', modifications: ['m2'] });
    expect(queuedLoggedSet(edited)).toEqual(
      expect.objectContaining({ weight: 230, reps: 4, notes: '', modifications: [{ id: 'm2', name: 'Belt' }] }),
    );
  });

  it('takes a queued set out of its group without touching its other values', () => {
    const queued = queue({ ...REQUEST, setGroup: 'A', notes: 'kept' });
    const edited = editQueued(queued.id, { setGroup: null });
    if (!edited) throw new Error('not edited');
    const set = queuedLoggedSet(edited);
    expect(set).not.toHaveProperty('setGroup');
    expect(set.notes).toBe('kept');
  });

  it('takes an edit of a refused set the server never stored into the set it sends, and tries it again', () => {
    window.localStorage.setItem(
      'set-outbox:v1:user-a',
      JSON.stringify([{ id: 'q1', program: '5-3-1', request: REQUEST, version: 0, refused: 'bad weight' }]),
    );
    const edited = editQueued('q1', { weight: 200 });
    expect(edited?.refused).toBeUndefined();
    expect(edited?.request.weight).toBe(200);
    expect(edited?.edit).toBeUndefined();
  });

  it('keeps an edit of a stored set whose edit was refused apart, for the stored set', () => {
    window.localStorage.setItem(
      'set-outbox:v1:user-a',
      JSON.stringify([
        { id: 'q1', program: '5-3-1', request: REQUEST, version: 1, edit: { weight: 999 }, stored: stored('rec-1'), refused: 'bad weight' },
      ]),
    );
    const edited = editQueued('q1', { weight: 230 });
    expect(edited?.request).toEqual(REQUEST);
    expect(edited?.edit).toEqual({ weight: 230 });
  });

  it('returns null for an edit or a delete of a set no longer queued', () => {
    expect(editQueued('gone', { weight: 200 })).toBeNull();
    expect(deleteQueued('gone')).toBe(false);
  });

  it('marks a deleted set until its delete is sent, and drops a refused one at once', () => {
    const queued = queue();
    expect(deleteQueued(queued.id)).toBe(true);
    expect(readOutbox()[0]?.deleted).toBe(true);

    window.localStorage.setItem(
      'set-outbox:v1:user-a',
      JSON.stringify([{ id: 'q1', program: '5-3-1', request: REQUEST, version: 0, refused: 'bad weight' }]),
    );
    expect(deleteQueued('q1')).toBe(true);
    expect(readOutbox()).toEqual([]);
  });

  it('discards a set', () => {
    const queued = queue();
    expect(discardQueued(queued.id)).toBe(true);
    expect(readOutbox()).toEqual([]);
  });

  it('shows a set the server stored as stored when its refused edit is discarded', () => {
    window.localStorage.setItem(
      'set-outbox:v1:user-a',
      JSON.stringify([
        { id: 'q1', program: '5-3-1', macrocycleId: 'mc-a', request: REQUEST, version: 1, edit: { weight: 999 }, stored: stored('rec-1'), refused: 'bad weight' },
      ]),
    );
    const events: OutboxEvent[] = [];
    const stop = subscribeOutbox((e) => events.push(e));
    expect(discardQueued('q1')).toBe(true);
    stop();
    expect(events[0]).toEqual({ type: 'sent', id: 'q1', record: stored('rec-1'), macrocycleId: 'mc-a' });
    expect(readOutbox()).toEqual([]);
  });

  it('tells listeners when the queue changes, and stops when unsubscribed', () => {
    const events: OutboxEvent[] = [];
    const stop = subscribeOutbox((e) => events.push(e));
    queue();
    stop();
    queue();
    expect(events).toEqual([{ type: 'changed' }]);
  });

  it('matches a queued set to its workout, by macrocycle id where both have one', () => {
    const q: QueuedSet = { id: 'q', program: '5-3-1', macrocycleId: 'mc-a', request: REQUEST, version: 0 };
    const place = { program: '5-3-1', macrocycleNum: 7, macrocycleId: 'mc-a', workoutNum: 2 };
    expect(isQueuedFor(q, place)).toBe(true);
    expect(isQueuedFor(q, { ...place, macrocycleId: 'mc-b', macrocycleNum: 1 })).toBe(false);
    expect(isQueuedFor(q, { ...place, workoutNum: 3 })).toBe(false);
    expect(isQueuedFor({ ...q, macrocycleId: undefined }, { ...place, macrocycleId: undefined, macrocycleNum: 1 })).toBe(true);
  });

  it('says where waiting sets are, for one set and for several', () => {
    expect(keptOnDevice(1)).toBe('It’s kept on this device and sent when the connection returns.');
    expect(keptOnDevice(2)).toBe('They’re kept on this device and sent when the connection returns.');
  });
});

describe('sendsInProgress (#2898)', () => {
  it('is null when no send is going', () => {
    queue();
    expect(sendsInProgress(1_000)).toBeNull();
  });

  it('waits for the send going and gives the sets it stored, by the id the logger showed', async () => {
    const queued = queue();
    const sending = sendQueued(fakeWrites(), reports);

    const sent = await sendsInProgress(1_000);
    await sending;

    expect(sent).toEqual(new Map([[queuedRecordId(queued.id), stored('rec-1')]]));
  });

  it('gives up after its time, with what was sent so far', async () => {
    queue();
    const writes = fakeWrites();
    let answer: (record: LiftRecordResponse) => void = () => undefined;
    writes.create.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    const sending = sendQueued(writes, reports);

    await expect(sendsInProgress(10)).resolves.toEqual(new Map());
    // The run ends, so the next test's send isn't joined to it.
    answer(stored('rec-1'));
    await sending;
  });
});

describe('sendQueued (#2878)', () => {
  it('sends each set oldest first as logged, with its own id as the key, and empties the queue', async () => {
    const a = queue();
    const b = queue({ ...REQUEST, setNum: 2 });
    const writes = fakeWrites();
    const events: OutboxEvent[] = [];
    const stop = subscribeOutbox((e) => events.push(e));

    await sendQueued(writes, reports);
    stop();

    expect(writes.create.mock.calls.map(([q]) => q.id)).toEqual([a.id, b.id]);
    expect(readOutbox()).toEqual([]);
    expect(events.filter((e) => e.type === 'sent')).toEqual([
      { type: 'sent', id: a.id, record: stored('rec-1'), macrocycleId: 'mc-a' },
      { type: 'sent', id: b.id, record: stored('rec-2', { ...REQUEST, setNum: 2 }), macrocycleId: 'mc-a' },
    ]);
  });

  it('sends an edit made while waiting to the stored set, after the set as logged', async () => {
    const queued = queue();
    editQueued(queued.id, { weight: 235 });
    const writes = fakeWrites();
    const events: OutboxEvent[] = [];
    const stop = subscribeOutbox((e) => events.push(e));

    await sendQueued(writes, reports);
    stop();

    expect(writes.create.mock.calls[0]?.[0].request.weight).toBe(225);
    expect(writes.update).toHaveBeenCalledWith(expect.objectContaining({ id: queued.id }), 'rec-1', { weight: 235 });
    expect(events).toContainEqual(
      expect.objectContaining({ type: 'sent', id: queued.id, record: expect.objectContaining({ weight: 235 }) }),
    );
    expect(readOutbox()).toEqual([]);
  });

  it('sends an edit made after a send that may have reached the server with the same key and body', async () => {
    // The first resend timed out: the server may hold the set, so the edit must not change the create.
    const queued = queue();
    const writes = fakeWrites();
    writes.create.mockRejectedValueOnce(new DOMException('signal timed out', 'TimeoutError'));
    await sendQueued(writes, reports);
    editQueued(queued.id, { weight: 235 });

    await sendQueued(writes, reports);

    expect(writes.create.mock.calls.map(([q]) => [q.id, q.request])).toEqual([
      [queued.id, REQUEST],
      [queued.id, REQUEST],
    ]);
    expect(writes.update).toHaveBeenCalledWith(expect.anything(), 'rec-1', { weight: 235 });
  });

  it('sends an edit made while the set itself is being sent', async () => {
    const queued = queue();
    const writes = fakeWrites();
    writes.create.mockImplementationOnce(async (q) => {
      editQueued(q.id, { weight: 240 });
      return stored('rec-1');
    });

    await sendQueued(writes, reports);

    expect(writes.update).toHaveBeenCalledWith(expect.objectContaining({ id: queued.id }), 'rec-1', { weight: 240 });
    expect(readOutbox()).toEqual([]);
  });

  it('deletes a set deleted while waiting from the server once it is stored there', async () => {
    const queued = queue();
    deleteQueued(queued.id);
    const writes = fakeWrites();
    const events: OutboxEvent[] = [];
    const stop = subscribeOutbox((e) => events.push(e));

    await sendQueued(writes, reports);
    stop();

    expect(writes.create).toHaveBeenCalledTimes(1);
    expect(writes.remove).toHaveBeenCalledWith(expect.objectContaining({ id: queued.id }), 'rec-1');
    expect(events.some((e) => e.type === 'sent')).toBe(false);
    expect(readOutbox()).toEqual([]);
  });

  // Was counted as done until #3017: a 404 can also mean its workout moved to another date, where
  // the set is still stored, so the lifter is told.
  it('marks a delete the server can’t find as not saved, with a message', async () => {
    const queued = queue();
    deleteQueued(queued.id);
    const writes = fakeWrites();
    writes.remove.mockRejectedValueOnce(new ApiClientError('gone', 404));

    await sendQueued(writes, reports);

    expect(readOutbox()).toEqual([expect.objectContaining({ id: queued.id, refused: SET_GONE_DELETE_MESSAGE })]);
  });

  it('drops a deleted set the server refuses, since nothing was stored', async () => {
    const queued = queue();
    deleteQueued(queued.id);
    const writes = fakeWrites();
    writes.create.mockRejectedValueOnce(new ApiClientError('bad', 400));

    await sendQueued(writes, reports);

    expect(writes.remove).not.toHaveBeenCalled();
    expect(readOutbox().find((q) => q.id === queued.id)).toBeUndefined();
  });

  it('sends a set again at its macrocycle’s new number, with the same key', async () => {
    const queued = queue();
    const writes = fakeWrites();
    writes.create.mockRejectedValueOnce(
      new ApiClientError('moved', 409, 'macrocycle-moved', { macrocycleNum: 3 }),
    );

    await sendQueued(writes, reports);

    expect(writes.create.mock.calls.map(([q]) => [q.id, q.request.macrocycleNum])).toEqual([
      [queued.id, 1],
      [queued.id, 3],
    ]);
    expect(readOutbox()).toEqual([]);
  });

  it('stops at no connection and keeps that set and the rest', async () => {
    queue();
    queue({ ...REQUEST, setNum: 2 });
    const writes = fakeWrites();
    writes.create.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    const failed = jest.fn();

    await sendQueued(writes, { ...reports, failed });

    expect(writes.create).toHaveBeenCalledTimes(1);
    expect(readOutbox()).toHaveLength(2);
    expect(failed).toHaveBeenCalledTimes(1);
  });

  it('goes on past a set the server fails on, keeping it to try again', async () => {
    const a = queue();
    queue({ ...REQUEST, setNum: 2 });
    const writes = fakeWrites();
    writes.create.mockRejectedValueOnce(new ApiClientError('boom', 500));

    await sendQueued(writes, reports);

    expect(readOutbox().map((q) => q.id)).toEqual([a.id]);
    expect(readOutbox()[0]?.refused).toBeUndefined();
  });

  it('marks a refused set with the message and goes on to the next', async () => {
    const a = queue();
    queue({ ...REQUEST, setNum: 2 });
    const writes = fakeWrites();
    writes.create.mockRejectedValueOnce(new ApiClientError('Weight is too heavy', 400));

    await sendQueued(writes, reports);

    expect(readOutbox()).toEqual([expect.objectContaining({ id: a.id, refused: 'Weight is too heavy' })]);
    // A refused set isn't sent again until it is edited.
    await sendQueued(writes, reports);
    expect(writes.create).toHaveBeenCalledTimes(2);
  });

  it('sends a set queued while the run is going', async () => {
    queue();
    const writes = fakeWrites();
    writes.create.mockImplementationOnce(async (q) => {
      queue({ ...REQUEST, setNum: 2 });
      return stored('rec-1', q.request);
    });

    await sendQueued(writes, reports);

    expect(writes.create).toHaveBeenCalledTimes(2);
    expect(readOutbox()).toEqual([]);
  });

  it('sends a later set after a run that had nothing to send', async () => {
    const writes = fakeWrites();
    await sendQueued(writes, reports);
    queue();
    await sendQueued(writes, reports);
    expect(writes.create).toHaveBeenCalledTimes(1);
    expect(readOutbox()).toEqual([]);
  });

  it('runs once at a time: a second call joins the first', async () => {
    queue();
    const writes = fakeWrites();
    let release: () => void = () => undefined;
    writes.create.mockImplementationOnce(
      (q) => new Promise((resolve) => (release = () => resolve(stored('rec-1', q.request)))),
    );
    const first = sendQueued(writes, reports);
    const second = sendQueued(writes, reports);
    release();
    await Promise.all([first, second]);
    expect(writes.create).toHaveBeenCalledTimes(1);
  });

  it('sends the edit of a set the server refused, as the set itself, under the same key', async () => {
    const queued = queue();
    const writes = fakeWrites();
    writes.create.mockRejectedValueOnce(new ApiClientError('Weight is too heavy', 400));
    await sendQueued(writes, reports);
    editQueued(queued.id, { weight: 200 });

    await sendQueued(writes, reports);

    expect(writes.create.mock.calls.map(([q]) => [q.id, q.request.weight])).toEqual([
      [queued.id, 225],
      [queued.id, 200],
    ]);
    expect(writes.update).not.toHaveBeenCalled();
    expect(readOutbox()).toEqual([]);
  });

  it('leaves a set edited while its write was refused to be tried again, with the edit', async () => {
    const queued = queue();
    const writes = fakeWrites();
    writes.create.mockImplementationOnce(async (q) => {
      editQueued(q.id, { weight: 200 });
      throw new ApiClientError('Weight is too heavy', 400);
    });

    await sendQueued(writes, reports);

    const [after] = readOutbox();
    expect(after?.id).toBe(queued.id);
    expect(after?.refused).toBeUndefined();
    expect(after?.request.weight).toBe(200);

    await sendQueued(writes, reports);
    expect(writes.create.mock.calls[1]?.[0].request.weight).toBe(200);
    expect(readOutbox()).toEqual([]);
  });

  // Was dropped without a word until #3017: the lifter's edit is lost, so they're told.
  it('marks a set whose stored set was deleted elsewhere before its edit arrived as not saved', async () => {
    const queued = queue();
    editQueued(queued.id, { weight: 235 });
    const writes = fakeWrites();
    writes.update.mockRejectedValueOnce(new ApiClientError('gone', 404));

    await sendQueued(writes, reports);

    expect(readOutbox()).toEqual([expect.objectContaining({ id: queued.id, refused: SET_GONE_MESSAGE })]);
  });

  it('stops the run, and keeps the set, when storage refuses what the send must keep', async () => {
    queue();
    queue({ ...REQUEST, setNum: 2 });
    const writes = fakeWrites();
    const setItem = jest.spyOn(Storage.prototype, 'setItem');
    writes.create.mockImplementationOnce(async (q) => {
      setItem.mockImplementation(() => {
        throw new DOMException('full', 'QuotaExceededError');
      });
      return stored('rec-1', q.request);
    });

    await sendQueued(writes, reports);
    setItem.mockRestore();

    expect(writes.create).toHaveBeenCalledTimes(1);
    expect(readOutbox()).toHaveLength(2);
  });

  it('stops when another user signs in during the run, leaving their sets alone', async () => {
    const a = queue();
    queue({ ...REQUEST, setNum: 2 });
    const writes = fakeWrites();
    writes.create.mockImplementationOnce(async (q) => {
      setOutboxOwner('user-b');
      return stored('rec-1', q.request);
    });

    await sendQueued(writes, reports);

    expect(writes.create).toHaveBeenCalledTimes(1);
    setOutboxOwner('user-a');
    // The first set is resent under its key, which the server answers with the stored set.
    expect(readOutbox().map((q) => q.id)).toContain(a.id);
    expect(readOutbox()).toHaveLength(2);
  });
});

describe('queueChange (#2897)', () => {
  const PLACE = {
    program: '5-3-1',
    macrocycleNum: 1,
    workoutNum: 2,
    date: '2026-12-23',
    lift: 'Back Squat',
    setNum: 1,
  };
  const LOGGED = {
    id: 'rec-1',
    weight: 225,
    reps: 5,
    notes: 'belt',
    modifications: [{ id: 'mod-vest', name: 'Vest', amount: 20 }],
    plannedWeight: 225,
  };

  function change(edit: { weight: number }) {
    const queued = queueChange({ id: 'key-c', macrocycleId: 'mc-a', place: PLACE, logged: LOGGED }, { edit });
    if (!queued) throw new Error('not queued');
    return queued;
  }

  it('shows the saved set with the edit applied, under its queued id, for its workout', () => {
    const queued = change({ weight: 230 });

    expect(queuedLoggedSet(queued)).toEqual(
      expect.objectContaining({ id: queuedRecordId('key-c'), weight: 230, reps: 5, notes: 'belt', plannedWeight: 225 }),
    );
    expect(queued.request).toEqual(
      expect.objectContaining({ modifications: ['mod-vest'], modificationAmounts: { 'mod-vest': 20 } }),
    );
    expect(isQueuedFor(queued, { program: '5-3-1', macrocycleNum: 1, macrocycleId: 'mc-a', workoutNum: 2 })).toBe(true);
    expect(queuedChangesByRecord(readOutbox()).get('rec-1')?.id).toBe('key-c');
  });

  it('sends the edit alone to the saved set, and the set leaves the queue as the server stored it', async () => {
    change({ weight: 230 });
    const writes = fakeWrites();
    const events: OutboxEvent[] = [];
    const stop = subscribeOutbox((e) => events.push(e));

    await sendQueued(writes, reports);
    stop();

    expect(writes.create).not.toHaveBeenCalled();
    expect(writes.update).toHaveBeenCalledWith(expect.anything(), 'rec-1', expect.objectContaining({ weight: 230 }));
    expect(events).toContainEqual(
      expect.objectContaining({ type: 'sent', id: 'key-c', record: expect.objectContaining({ id: 'rec-1', weight: 230 }) }),
    );
    expect(readOutbox()).toEqual([]);
  });

  it('sends a delete alone to the saved set', async () => {
    queueChange({ id: 'key-d', place: PLACE, logged: LOGGED }, { deleted: true });
    const writes = fakeWrites();

    await sendQueued(writes, reports);

    expect(writes.create).not.toHaveBeenCalled();
    expect(writes.remove).toHaveBeenCalledWith(expect.anything(), 'rec-1');
    expect(readOutbox()).toEqual([]);
  });

  it('shows a kept change from the set as logged, every field it carries kept', () => {
    // Every field a logged set can carry: a field `requestOf` leaves out would vanish from the row.
    const full = {
      ...LOGGED,
      holdsMax: true as const,
      overTime: true as const,
      loggedBodyWeight: 180,
      setStyle: 'drop' as const,
      stages: [{ weight: 185, reps: 4 }],
      setGroup: 'A',
    };
    const queued = queueChange({ id: 'key-f', place: PLACE, logged: full }, { edit: {} });
    if (!queued) throw new Error('queueChange kept nothing');
    const { id: _id, ...shown } = queuedLoggedSet(queued);
    const { id: _loggedId, ...expected } = full;
    expect(shown).toEqual(expect.objectContaining(expected));
  });

  it('sends a Log of the same set only after its kept delete, even past a failed delete', async () => {
    queueChange({ id: 'key-d', place: PLACE, logged: LOGGED }, { deleted: true });
    expect(keptDeleteWaits(REQUEST)).toBe(true);
    queueSet({ id: 'key-log', program: '5-3-1', request: REQUEST });
    const writes = fakeWrites();
    writes.remove.mockRejectedValueOnce(new ApiClientError('down', 503));

    await sendQueued(writes, reports);
    // The delete failed in a way a resend can fix; the Log behind it waits too.
    expect(writes.create).not.toHaveBeenCalled();
    expect(readOutbox().map((q) => q.id)).toEqual(['key-d', 'key-log']);

    await sendQueued(writes, reports);
    expect(writes.remove).toHaveBeenCalledTimes(2);
    expect(writes.create).toHaveBeenCalledTimes(1);
    expect(writes.remove.mock.invocationCallOrder[1]).toBeLessThan(writes.create.mock.invocationCallOrder[0] ?? 0);
    expect(readOutbox()).toEqual([]);
    expect(keptDeleteWaits(REQUEST)).toBe(false);
  });

  it('keeps the change while the connection is still down, to be tried again', async () => {
    change({ weight: 230 });
    const writes = fakeWrites();
    writes.update.mockRejectedValueOnce(new TypeError('Failed to fetch'));

    await sendQueued(writes, reports);

    expect(readOutbox()).toEqual([expect.objectContaining({ id: 'key-c', edit: { weight: 230 } })]);
  });

  it('takes a later edit into the waiting change, and a later delete over it', async () => {
    change({ weight: 230 });
    editQueued('key-c', { weight: 235 });
    expect(readOutbox()[0]?.edit).toEqual({ weight: 235 });

    expect(deleteQueued('key-c')).toBe(true);
    const writes = fakeWrites();
    await sendQueued(writes, reports);

    expect(writes.update).not.toHaveBeenCalled();
    expect(writes.remove).toHaveBeenCalledWith(expect.anything(), 'rec-1');
  });

  it('puts the saved set back when a refused change is discarded', async () => {
    change({ weight: 230 });
    const writes = fakeWrites();
    writes.update.mockRejectedValueOnce(new ApiClientError('Weight is too heavy', 400));
    await sendQueued(writes, reports);
    expect(readOutbox()[0]?.refused).toBe('Weight is too heavy');

    const events: OutboxEvent[] = [];
    const stop = subscribeOutbox((e) => events.push(e));
    expect(discardQueued('key-c')).toBe(true);
    stop();

    expect(events).toContainEqual(
      expect.objectContaining({ type: 'sent', id: 'key-c', record: expect.objectContaining({ id: 'rec-1', weight: 225 }) }),
    );
    expect(readOutbox()).toEqual([]);
  });
});

describe('a kept change whose set moved before it was sent (#3017)', () => {
  const PLACE = {
    program: '5-3-1',
    macrocycleNum: 1,
    workoutNum: 2,
    date: '2026-12-23',
    lift: 'Back Squat',
    setNum: 1,
  };
  // The API's ids name the set's place, so a renumber changes them.
  const AT_1 = buildLiftRecordId('5-3-1', { ...PLACE, macrocycleNum: 1, date: new Date(2026, 11, 23) });
  const AT_3 = buildLiftRecordId('5-3-1', { ...PLACE, macrocycleNum: 3, date: new Date(2026, 11, 23) });
  const LOGGED = { id: AT_1, weight: 225, reps: 5, notes: '', plannedWeight: 225 };
  const MOVED = () => new ApiClientError('moved', 409, 'macrocycle-moved', { macrocycleNum: 3 });

  it('sends an edit to the set at its macrocycle’s new number, and isn’t refused', async () => {
    queueChange({ id: 'key-m', macrocycleId: 'mc-a', place: PLACE, logged: LOGGED }, { edit: { weight: 230 } });
    const writes = fakeWrites();
    writes.update.mockRejectedValueOnce(MOVED());

    await sendQueued(writes, reports);

    expect(writes.update.mock.calls.map((c) => c[1])).toEqual([AT_1, AT_3]);
    expect(writes.update.mock.calls[1]?.[0].request.macrocycleNum).toBe(3);
    expect(readOutbox()).toEqual([]);
  });

  it('sends a delete to the set at its macrocycle’s new number', async () => {
    queueChange({ id: 'key-m', macrocycleId: 'mc-a', place: PLACE, logged: LOGGED }, { deleted: true });
    const writes = fakeWrites();
    writes.remove.mockRejectedValueOnce(MOVED());

    await sendQueued(writes, reports);

    expect(writes.remove.mock.calls.map((c) => c[1])).toEqual([AT_1, AT_3]);
    expect(readOutbox()).toEqual([]);
  });

  it('marks an edit whose set is gone (rescheduled or deleted) as not saved, with a message', async () => {
    queueChange({ id: 'key-m', macrocycleId: 'mc-a', place: PLACE, logged: LOGGED }, { edit: { weight: 230 } });
    const writes = fakeWrites();
    writes.update.mockRejectedValueOnce(new ApiClientError('gone', 404));

    await sendQueued(writes, reports);

    expect(readOutbox()).toEqual([expect.objectContaining({ id: 'key-m', refused: SET_GONE_MESSAGE })]);
  });

  it('marks a delete whose set is gone (rescheduled or deleted) as not saved, keeping the 404', async () => {
    queueChange({ id: 'key-m', macrocycleId: 'mc-a', place: PLACE, logged: LOGGED }, { deleted: true });
    const writes = fakeWrites();
    const notFound = new ApiClientError('gone', 404);
    writes.remove.mockRejectedValueOnce(notFound);
    const refusal = jest.fn((err: unknown) => (err instanceof Error ? err.message : 'refused'));

    await sendQueued(writes, { refusal });

    expect(readOutbox()).toEqual([expect.objectContaining({ id: 'key-m', refused: SET_GONE_DELETE_MESSAGE })]);
    // The API's answer stays with it, so the error reported says what the server said.
    expect((refusal.mock.calls[0]?.[0] as Error).cause).toBe(notFound);
  });

  it('discards a change whose set is gone without putting that set back as logged', async () => {
    queueChange({ id: 'key-m', macrocycleId: 'mc-a', place: PLACE, logged: LOGGED }, { deleted: true });
    const writes = fakeWrites();
    writes.remove.mockRejectedValueOnce(new ApiClientError('gone', 404));
    // Worded by the reporter, as a later version might word it: what the entry knows can't hang on it.
    await sendQueued(writes, { refusal: () => 'Other words.' });
    const events: string[] = [];
    const unsubscribe = subscribeOutbox((e) => events.push(e.type));

    expect(discardQueued('key-m')).toBe(true);

    unsubscribe();
    // The server just said this set isn't there, so no stored set is swapped in.
    expect(events).not.toContain('sent');
    expect(readOutbox()).toEqual([]);
  });

  it('marks a change refused when its set’s id can’t be read to follow a renumber', async () => {
    const logged = { ...LOGGED, id: 'not-a-lift-record-id' };
    queueChange({ id: 'key-m', macrocycleId: 'mc-a', place: PLACE, logged }, { edit: { weight: 230 } });
    const writes = fakeWrites();
    writes.update.mockRejectedValueOnce(MOVED());

    await sendQueued(writes, reports);

    expect(writes.update).toHaveBeenCalledTimes(1);
    expect(readOutbox()).toEqual([expect.objectContaining({ id: 'key-m', refused: 'moved' })]);
  });
});
