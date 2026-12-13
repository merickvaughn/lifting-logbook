import 'reflect-metadata';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import type { WorkoutResponse } from '@lifting-logbook/types';
import { MACROCYCLE_ID_HEADER } from '@lifting-logbook/types/values';
import { createTestApp } from '../testing/create-test-app';

/**
 * An override of one occurrence of a lift the workout lists twice changes that occurrence only
 * (#1637), through the API and the in-memory repository: add X, swap it for Y, add X again (the
 * flow #1109 fixes), then swap or remove the second X.
 */
describe('Lift overrides of one occurrence (e2e, in-memory adapters, #1637)', () => {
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
    const inject = (method: string, url: string, body?: unknown) =>
      app.getHttpAdapter().getInstance().inject({
        method: method as 'GET',
        url,
        headers: {
          authorization: `Bearer ${user}`,
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
          ...(sent.macrocycleId === undefined ? {} : { [MACROCYCLE_ID_HEADER]: sent.macrocycleId }),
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
    const save = async (body: Record<string, unknown>) => {
      const res = await inject('POST', overrides, body);
      expect(res.statusCode).toBe(201);
    };
    return { save, workout };
  };

  /** The lifts the workout added: the ones past the program's day. */
  const added = (w: WorkoutResponse) => w.lifts.filter((l) => l.added).map((l) => l.lift);

  const addSwapAdd = async (user: Awaited<ReturnType<typeof as>>) => {
    await user.save({ action: 'add', lift: 'Chin-up' });
    await user.save({ action: 'replace', lift: 'Chin-up', replacedBy: 'Pull-up' });
    await user.save({ action: 'add', lift: 'Chin-up' });
    const w = await user.workout();
    expect(added(w)).toEqual(['Pull-up', 'Chin-up']);
    return w.lifts.find((l) => l.lift === 'Chin-up')?.occurrence;
  };

  it('a swap of the second Chin-up swaps it only, keeping the first swap', async () => {
    const user = await as('occurrence-swap');
    const occurrence = await addSwapAdd(user);
    await user.save({ action: 'replace', lift: 'Chin-up', replacedBy: 'Face Pulls', occurrence });
    expect(added(await user.workout())).toEqual(['Pull-up', 'Face Pulls']);
  });

  it('a remove of the second Chin-up removes it only, keeping the first add and its swap', async () => {
    const user = await as('occurrence-remove');
    const occurrence = await addSwapAdd(user);
    await user.save({ action: 'remove', lift: 'Chin-up', occurrence });
    expect(added(await user.workout())).toEqual(['Pull-up']);
  });

  it('a swap that deletes an earlier swap’s row leaves the other slots’ lifts alone', async () => {
    // Two added slots, each swapped to Pull-up; the first back to Chin-up, then to Face Pulls,
    // which deletes the first slot's original swap. The second slot stays Pull-up.
    const user = await as('occurrence-superseded-swap');
    await user.save({ action: 'add', lift: 'Chin-up' });
    await user.save({ action: 'add', lift: 'Ring Row' });
    await user.save({ action: 'replace', lift: 'Chin-up', replacedBy: 'Pull-up' });
    await user.save({ action: 'replace', lift: 'Ring Row', replacedBy: 'Pull-up' });
    expect(added(await user.workout())).toEqual(['Pull-up', 'Pull-up']);
    await user.save({ action: 'replace', lift: 'Pull-up', replacedBy: 'Chin-up' });
    await user.save({ action: 'replace', lift: 'Chin-up', replacedBy: 'Face Pulls' });
    expect(added(await user.workout())).toEqual(['Face Pulls', 'Pull-up']);
  });
});
