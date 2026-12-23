import { ApiClientError } from '@lifting-logbook/api-client';
import type { CreateLiftRecordRequest, LiftRecordResponse } from '@lifting-logbook/types';
import {
  editQueued,
  isQueuedFor,
  isResendable,
  queueSet,
  queuedIdOf,
  queuedLoggedSet,
  readOutbox,
  removeQueued,
  sendQueued,
  subscribeOutbox,
  type OutboxEvent,
  type QueuedSet,
} from '../setOutbox';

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

function stored(id: string, request = REQUEST): LiftRecordResponse {
  return { ...request, id, date: '2026-12-23' } as unknown as LiftRecordResponse;
}

const refusal = (err: unknown) => (err instanceof Error ? err.message : 'refused');

beforeEach(() => {
  window.localStorage.clear();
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
  it('keeps a queued set in localStorage, where a reload finds it', () => {
    const queued = queueSet({ program: '5-3-1', macrocycleId: 'mc-a', request: REQUEST }, 1000);
    expect(queued).not.toBeNull();
    expect(JSON.parse(window.localStorage.getItem('set-outbox:v1') ?? '[]')).toEqual([queued]);
    expect(readOutbox()).toEqual([queued]);
  });

  it('gives each queued set its own id', () => {
    const a = queueSet({ program: '5-3-1', request: REQUEST });
    const b = queueSet({ program: '5-3-1', request: { ...REQUEST, setNum: 2 } });
    expect(a?.id).not.toEqual(b?.id);
  });

  it('returns null, and changes nothing, when storage refuses the set', () => {
    const setItem = jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });
    expect(queueSet({ program: '5-3-1', request: REQUEST })).toBeNull();
    setItem.mockRestore();
    expect(readOutbox()).toEqual([]);
  });

  it('reads a list that is not ours as empty', () => {
    window.localStorage.setItem('set-outbox:v1', '{"not":"a list"}');
    expect(readOutbox()).toEqual([]);
    window.localStorage.setItem('set-outbox:v1', '[{"id":1}]');
    expect(readOutbox()).toEqual([]);
  });

  it('shows a queued set under an id the logger can tell apart, with its values and modifications', () => {
    const queued = queueSet({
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

  it('applies an edit to the queued copy, which is what gets sent', () => {
    const queued = queueSet({
      program: '5-3-1',
      request: { ...REQUEST, notes: 'x', modifications: ['m1', 'm2'], modificationAmounts: { m1: 2, m2: 3 } },
    });
    if (!queued) throw new Error('not queued');
    const edited = editQueued(queued.id, { weight: 230, reps: 4, modifications: ['m2'] }, [{ id: 'm2', name: 'Belt' }]);
    expect(edited?.request).toEqual(
      expect.objectContaining({ weight: 230, reps: 4, modifications: ['m2'], modificationAmounts: { m2: 3 } }),
    );
    expect(edited?.request).not.toHaveProperty('notes');
    expect(edited?.modifications).toEqual([{ id: 'm2', name: 'Belt' }]);
    expect(readOutbox()[0]?.request.weight).toBe(230);
  });

  it('clears a refusal when the set is edited, so it is tried again', () => {
    window.localStorage.setItem(
      'set-outbox:v1',
      JSON.stringify([{ id: 'q1', program: '5-3-1', request: REQUEST, queuedAt: 1, refused: 'bad weight' }]),
    );
    expect(editQueued('q1', { weight: 200 }, undefined)?.refused).toBeUndefined();
  });

  it('removes a set from the queue', () => {
    const queued = queueSet({ program: '5-3-1', request: REQUEST });
    if (!queued) throw new Error('not queued');
    expect(removeQueued(queued.id)).toBe(true);
    expect(readOutbox()).toEqual([]);
  });

  it('tells listeners when the queue changes, and stops when unsubscribed', () => {
    const events: OutboxEvent[] = [];
    const stop = subscribeOutbox((e) => events.push(e));
    queueSet({ program: '5-3-1', request: REQUEST });
    stop();
    queueSet({ program: '5-3-1', request: REQUEST });
    expect(events).toEqual([{ type: 'changed' }]);
  });

  it('matches a queued set to its workout, by macrocycle id where both have one', () => {
    const q = { id: 'q', program: '5-3-1', macrocycleId: 'mc-a', request: REQUEST, queuedAt: 1 } as QueuedSet;
    const place = { program: '5-3-1', macrocycleNum: 7, macrocycleId: 'mc-a', workoutNum: 2 };
    expect(isQueuedFor(q, place)).toBe(true);
    expect(isQueuedFor(q, { ...place, macrocycleId: 'mc-b', macrocycleNum: 1 })).toBe(false);
    expect(isQueuedFor(q, { ...place, workoutNum: 3 })).toBe(false);
    expect(isQueuedFor({ ...q, macrocycleId: undefined }, { ...place, macrocycleId: undefined, macrocycleNum: 1 })).toBe(true);
  });
});

describe('sendQueued (#2878)', () => {
  it('sends each set oldest first with its own id as the key, and empties the queue', async () => {
    const a = queueSet({ program: '5-3-1', request: REQUEST });
    const b = queueSet({ program: '5-3-1', request: { ...REQUEST, setNum: 2 } });
    const sent: QueuedSet[] = [];
    const events: OutboxEvent[] = [];
    const stop = subscribeOutbox((e) => events.push(e));

    await sendQueued(async (q) => {
      sent.push(q);
      return stored(`rec-${q.request.setNum}`, q.request);
    }, refusal);
    stop();

    expect(sent.map((q) => q.id)).toEqual([a?.id, b?.id]);
    expect(readOutbox()).toEqual([]);
    expect(events.filter((e) => e.type === 'sent')).toEqual([
      { type: 'sent', id: a?.id, record: expect.objectContaining({ id: 'rec-1' }) },
      { type: 'sent', id: b?.id, record: expect.objectContaining({ id: 'rec-2' }) },
    ]);
  });

  it('stops at a failure a resend can fix and keeps that set and the rest', async () => {
    queueSet({ program: '5-3-1', request: REQUEST });
    queueSet({ program: '5-3-1', request: { ...REQUEST, setNum: 2 } });
    const send = jest.fn().mockRejectedValue(new TypeError('Failed to fetch'));

    await sendQueued(send, refusal);

    expect(send).toHaveBeenCalledTimes(1);
    expect(readOutbox()).toHaveLength(2);
    expect(readOutbox().every((q) => q.refused === undefined)).toBe(true);
  });

  it('marks a refused set with the message and goes on to the next', async () => {
    queueSet({ program: '5-3-1', request: REQUEST });
    queueSet({ program: '5-3-1', request: { ...REQUEST, setNum: 2 } });
    const send = jest
      .fn()
      .mockRejectedValueOnce(new ApiClientError('That macrocycle is read-only.', 409, 'macrocycle-read-only'))
      .mockResolvedValueOnce(stored('rec-2'));

    await sendQueued(send, refusal);

    expect(readOutbox()).toEqual([expect.objectContaining({ refused: 'That macrocycle is read-only.' })]);
    // A refused set isn't sent again until it's edited.
    await sendQueued(send, refusal);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('sends a later set after a run that had nothing to send', async () => {
    // A run over only refused sets settles at once; it must not leave the next run joined to it.
    window.localStorage.setItem(
      'set-outbox:v1',
      JSON.stringify([{ id: 'q1', program: '5-3-1', request: REQUEST, queuedAt: 1, refused: 'bad' }]),
    );
    const send = jest.fn().mockResolvedValue(stored('rec-2'));
    await sendQueued(send, refusal);
    queueSet({ program: '5-3-1', request: { ...REQUEST, setNum: 2 } });

    await sendQueued(send, refusal);

    expect(send).toHaveBeenCalledTimes(1);
    expect(readOutbox()).toEqual([expect.objectContaining({ id: 'q1' })]);
  });

  it('runs once at a time: a second call joins the first', async () => {
    queueSet({ program: '5-3-1', request: REQUEST });
    let resolve: (r: LiftRecordResponse) => void = () => {};
    const send = jest.fn(() => new Promise<LiftRecordResponse>((r) => (resolve = r)));

    const first = sendQueued(send, refusal);
    const second = sendQueued(send, refusal);
    resolve(stored('rec-1'));
    await Promise.all([first, second]);

    expect(send).toHaveBeenCalledTimes(1);
  });

  it("won't edit or remove a set while it's being sent", async () => {
    const queued = queueSet({ program: '5-3-1', request: REQUEST });
    if (!queued) throw new Error('not queued');
    let resolve: (r: LiftRecordResponse) => void = () => {};
    const run = sendQueued(() => new Promise<LiftRecordResponse>((r) => (resolve = r)), refusal);
    await Promise.resolve();

    expect(editQueued(queued.id, { weight: 1 }, undefined)).toBeNull();
    expect(removeQueued(queued.id)).toBe(false);
    resolve(stored('rec-1'));
    await run;
    expect(readOutbox()).toEqual([]);
  });
});
