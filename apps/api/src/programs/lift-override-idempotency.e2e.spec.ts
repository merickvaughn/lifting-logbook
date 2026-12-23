import 'reflect-metadata';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import type {
  WorkoutResponse,
} from '@lifting-logbook/types';
import {
  IDEMPOTENCY_KEY_HEADER,
  IDEMPOTENT_REPLAYED_HEADER,
  MACROCYCLE_ID_HEADER,
} from '@lifting-logbook/types/values';
import { createTestApp } from '../testing/create-test-app';

/**
 * A lift-override write sent again with its `Idempotency-Key` gets the first response and isn't
 * stored again (#1662): a retried add after a lost response lists the lift once more, not twice.
 * Through the API and the in-memory repository; the Postgres key store's transaction and waiting
 * are in idempotency-key.repository.db.e2e.spec.ts.
 */
// spec: quality-8, requirement-14
describe('Lift-override writes with an Idempotency-Key (e2e, in-memory adapters, #1662)', () => {
  const PROGRAM = '5-3-1';
  const base = `/programs/${PROGRAM}`;
  const overrides = `${base}/macrocycles/1/workouts/1/lift-overrides`;
  let app: NestFastifyApplication;

  beforeAll(async () => {
    app = await createTestApp();
  });

  afterAll(async () => {
    await app.close();
  });

  /** Each test acts as its own user, so the in-memory store starts empty. */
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
    const init = await inject('POST', `${base}/macrocycles/initialize`, { macrocycleDate: '2026-01-05' });
    expect(init.statusCode).toBe(201);
    const workout = async () => {
      const res = await inject('GET', `${base}/workouts/1`);
      expect(res.statusCode).toBe(200);
      return res.json() as WorkoutResponse;
    };
    sent.macrocycleId = (await workout()).macrocycleId;
    const save = (body: Record<string, unknown>, key?: string) => inject('POST', overrides, body, key);
    /** Sends the write as a page for another macrocycle would, with that macrocycle's id. */
    const saveFor = async (macrocycleId: string, body: Record<string, unknown>, key: string) => {
      const own = sent.macrocycleId;
      sent.macrocycleId = macrocycleId;
      try {
        return await inject('POST', overrides, body, key);
      } finally {
        sent.macrocycleId = own;
      }
    };
    /** Sends the write to another macrocycle number, as a page loaded before a renumber would. */
    const saveAt = (macrocycleNum: number, body: Record<string, unknown>, key: string) =>
      inject('POST', overrides.replace('/macrocycles/1/', `/macrocycles/${macrocycleNum}/`), body, key);
    return { save, saveFor, saveAt, workout };
  };

  /** The lifts the workout added: the ones past the program's day. */
  const added = (w: WorkoutResponse) => w.lifts.filter((l) => l.added).map((l) => l.lift);

  it('lists a retried add once more, not twice more, and replays the first response', async () => {
    const user = await as('idempotency-retry');
    const add = { action: 'add', lift: 'Chin-up' };
    const first = await user.save(add, 'key-1');
    // The response is lost; the client sends the same add with the same key.
    const retry = await user.save(add, 'key-1');

    expect(first.statusCode).toBe(201);
    expect(first.headers[IDEMPOTENT_REPLAYED_HEADER.toLowerCase()]).toBeUndefined();
    expect(retry.statusCode).toBe(201);
    expect(retry.headers[IDEMPOTENT_REPLAYED_HEADER.toLowerCase()]).toBe('true');
    expect(retry.json()).toEqual(first.json());
    expect(added(await user.workout())).toEqual(['Chin-up']);
  });

  it('lists the lift twice for two adds the lifter meant, each with its own key', async () => {
    const user = await as('idempotency-two-adds');
    expect((await user.save({ action: 'add', lift: 'Chin-up' }, 'key-1')).statusCode).toBe(201);
    expect((await user.save({ action: 'add', lift: 'Chin-up' }, 'key-2')).statusCode).toBe(201);
    expect(added(await user.workout())).toEqual(['Chin-up', 'Chin-up']);
  });

  it('lists the lift twice for two adds sent without a key, as before', async () => {
    const user = await as('idempotency-no-key');
    expect((await user.save({ action: 'add', lift: 'Chin-up' })).statusCode).toBe(201);
    expect((await user.save({ action: 'add', lift: 'Chin-up' })).statusCode).toBe(201);
    expect(added(await user.workout())).toEqual(['Chin-up', 'Chin-up']);
  });

  it('refuses a key sent again with a different request as a 422, and stores nothing for it', async () => {
    const user = await as('idempotency-reused');
    expect((await user.save({ action: 'add', lift: 'Chin-up' }, 'key-1')).statusCode).toBe(201);
    const reused = await user.save({ action: 'add', lift: 'Face Pulls' }, 'key-1');
    expect(reused.statusCode).toBe(422);
    expect(reused.json()).toMatchObject({ statusCode: 422, code: 'idempotency-key-reused' });
    expect(added(await user.workout())).toEqual(['Chin-up']);
  });

  it('stores no response for a refused write, so its corrected retry runs', async () => {
    const user = await as('idempotency-refused');
    // A replace without its replacement is a 400, which stores nothing for the key.
    const refused = await user.save({ action: 'replace', lift: 'Squat' }, 'key-1');
    expect(refused.statusCode).toBe(400);
    const retried = await user.save({ action: 'add', lift: 'Chin-up' }, 'key-1');
    expect(retried.statusCode).toBe(201);
    expect(retried.headers[IDEMPOTENT_REPLAYED_HEADER.toLowerCase()]).toBeUndefined();
    expect(added(await user.workout())).toEqual(['Chin-up']);
  });

  it('refuses a key sent again for another macrocycle as a 422, instead of replaying', async () => {
    const user = await as('idempotency-other-macrocycle');
    const add = { action: 'add', lift: 'Chin-up' };
    expect((await user.save(add, 'key-1')).statusCode).toBe(201);
    const other = await user.saveFor('some-other-macrocycle', add, 'key-1');
    expect(other.statusCode).toBe(422);
    expect(other.json()).toMatchObject({ code: 'idempotency-key-reused' });
  });

  it("replays a retry sent to the macrocycle's new number with its id, instead of running it again", async () => {
    // The first save committed and its response was lost; an earlier macrocycle was then deleted,
    // so the lifter's retry goes to the macrocycle's new number, with the same macrocycle id.
    const user = await as('idempotency-renumbered');
    const add = { action: 'add', lift: 'Chin-up' };
    const first = await user.save(add, 'key-1');
    const retry = await user.saveAt(2, add, 'key-1');
    expect(retry.statusCode).toBe(201);
    expect(retry.headers[IDEMPOTENT_REPLAYED_HEADER.toLowerCase()]).toBe('true');
    expect(retry.json()).toEqual(first.json());
    expect(added(await user.workout())).toEqual(['Chin-up']);
  });

  it("keeps one user's key from another's", async () => {
    const a = await as('idempotency-user-a');
    const b = await as('idempotency-user-b');
    expect((await a.save({ action: 'add', lift: 'Chin-up' }, 'shared')).statusCode).toBe(201);
    const other = await b.save({ action: 'add', lift: 'Chin-up' }, 'shared');
    expect(other.statusCode).toBe(201);
    expect(other.headers[IDEMPOTENT_REPLAYED_HEADER.toLowerCase()]).toBeUndefined();
    expect(added(await b.workout())).toEqual(['Chin-up']);
  });

  it.each([
    ['empty', ''],
    ['too long', 'k'.repeat(256)],
    ['not visible ASCII', 'key with spaces'],
  ])('refuses a key that is %s as a 400', async (_label, key) => {
    const user = await as(`idempotency-bad-key-${key.length}-${key.includes(' ')}`);
    const res = await user.save({ action: 'add', lift: 'Chin-up' }, key);
    expect(res.statusCode).toBe(400);
    expect(res.json().message).toMatch(/^Idempotency-Key must be one value/);
    expect(added(await user.workout())).toEqual([]);
  });
});
