import 'reflect-metadata';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import type {
  LiftRecordResponse,
  WorkoutResponse,
} from '@lifting-logbook/types';
import {
  IDEMPOTENCY_KEY_HEADER,
  IDEMPOTENT_REPLAYED_HEADER,
  MACROCYCLE_ID_HEADER,
} from '@lifting-logbook/types/values';
import { IDEMPOTENCY_KEY_TTL_MS } from '../ports/IIdempotencyKeyRepository';
import { createTestApp } from '../testing/create-test-app';

/**
 * Lift-record writes sent again with their `Idempotency-Key` get the first response and don't run
 * again (#1697): each test changes the set between the first request and its retry, so a retry
 * that ran would answer differently or change the set. Through the API and the in-memory key store;
 * the Postgres store's pruning is in idempotency-key.repository.db.e2e.spec.ts.
 */
// spec: quality-8, requirement-14
describe('Lift-record writes with an Idempotency-Key (e2e, in-memory adapters, #1697)', () => {
  const PROGRAM = '5-3-1';
  const base = `/programs/${PROGRAM}`;
  const SET = { macrocycleNum: 1, workoutNum: 1, date: '2026-01-05', lift: 'Squat', setNum: 1, weight: 225, reps: 5 };
  let app: NestFastifyApplication;

  beforeAll(async () => {
    app = await createTestApp();
  });

  afterAll(async () => {
    await app.close();
  });

  /** Each test acts as its own user, so the in-memory stores start empty. */
  const as = async (user: string) => {
    const sent: { macrocycleId?: string } = {};
    const inject = (method: string, url: string, body?: unknown, key?: string) =>
      app.getHttpAdapter().getInstance().inject({
        method: method as 'GET',
        url,
        headers: {
          authorization: `Bearer ${user}`,
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
          ...(sent.macrocycleId === undefined ? {} : { [MACROCYCLE_ID_HEADER]: sent.macrocycleId }),
          ...(key === undefined ? {} : { [IDEMPOTENCY_KEY_HEADER]: key }),
        },
        ...(body === undefined ? {} : { payload: JSON.stringify(body) }),
      });
    expect((await inject('POST', `${base}/macrocycles/initialize`, { macrocycleDate: '2026-01-05' })).statusCode).toBe(201);
    sent.macrocycleId = ((await inject('GET', `${base}/workouts/1`)).json() as WorkoutResponse).macrocycleId;
    const records = async () => (await inject('GET', `${base}/lift-records`)).json() as LiftRecordResponse[];
    const log = (body: Record<string, unknown>, key?: string) => inject('POST', `${base}/lift-records`, body, key);
    const edit = (id: string, body: Record<string, unknown>, key?: string) =>
      inject('PATCH', `${base}/lift-records/${encodeURIComponent(id)}`, body, key);
    const remove = (id: string, key?: string) =>
      inject('DELETE', `${base}/lift-records/${encodeURIComponent(id)}`, undefined, key);
    return { records, log, edit, remove };
  };

  const replayed = (res: { headers: Record<string, unknown> }) => res.headers[IDEMPOTENT_REPLAYED_HEADER.toLowerCase()];

  it('replays a retried POST instead of logging the set again', async () => {
    const user = await as('lift-record-idempotency-post');
    const first = await user.log(SET, 'key-1');
    expect(first.statusCode).toBe(201);
    expect(replayed(first)).toBeUndefined();
    const id = (first.json() as LiftRecordResponse).id;
    // The lifter edits the set, then the lost first request's retry arrives. Run, it would be a 409.
    expect((await user.edit(id, { weight: 230 })).statusCode).toBe(200);

    const retry = await user.log(SET, 'key-1');

    expect(retry.statusCode).toBe(201);
    expect(replayed(retry)).toBe('true');
    expect(retry.json()).toEqual(first.json());
    const records = await user.records();
    expect(records.map((r) => [r.setNum, r.weight])).toEqual([[1, 230]]);
  });

  it('replays a retried PATCH instead of applying it again', async () => {
    const user = await as('lift-record-idempotency-patch');
    const id = ((await user.log(SET)).json() as LiftRecordResponse).id;
    const first = await user.edit(id, { weight: 230 }, 'key-1');
    expect(first.statusCode).toBe(200);
    expect((await user.edit(id, { weight: 235 })).statusCode).toBe(200);

    const retry = await user.edit(id, { weight: 230 }, 'key-1');

    expect(retry.statusCode).toBe(200);
    expect(replayed(retry)).toBe('true');
    expect(retry.json()).toEqual(first.json());
    expect((await user.records()).map((r) => r.weight)).toEqual([235]);
  });

  it('replays a retried DELETE as its 204, where running it again would be a 404', async () => {
    const user = await as('lift-record-idempotency-delete');
    const id = ((await user.log(SET)).json() as LiftRecordResponse).id;
    expect((await user.remove(id, 'key-1')).statusCode).toBe(204);

    const retry = await user.remove(id, 'key-1');

    expect(retry.statusCode).toBe(204);
    expect(replayed(retry)).toBe('true');
    expect(retry.body).toBe('');
    expect((await user.remove(id)).statusCode).toBe(404);
  });

  it('refuses a key sent again with a different set as a 422, and logs nothing for it', async () => {
    const user = await as('lift-record-idempotency-reused');
    expect((await user.log(SET, 'key-1')).statusCode).toBe(201);
    const reused = await user.log({ ...SET, setNum: 2 }, 'key-1');
    expect(reused.statusCode).toBe(422);
    expect(reused.json()).toMatchObject({ code: 'idempotency-key-reused' });
    expect((await user.records()).map((r) => r.setNum)).toEqual([1]);
  });

  it('runs a write again once its key is older than 7 days', async () => {
    const user = await as('lift-record-idempotency-expired');
    const id = ((await user.log(SET)).json() as LiftRecordResponse).id;
    expect((await user.remove(id, 'key-1')).statusCode).toBe(204);
    const later = Date.now() + IDEMPOTENCY_KEY_TTL_MS + 1;
    const clock = jest.spyOn(Date, 'now').mockReturnValue(later);
    try {
      // The key is pruned, so the delete runs again and finds no set.
      const late = await user.remove(id, 'key-1');
      expect(late.statusCode).toBe(404);
      expect(replayed(late)).toBeUndefined();
    } finally {
      clock.mockRestore();
    }
  });
});
