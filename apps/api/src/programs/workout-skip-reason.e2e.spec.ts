import 'reflect-metadata';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import type { WorkoutResponse } from '@lifting-logbook/types';
import { MACROCYCLE_ID_HEADER } from '@lifting-logbook/types/values';
import { createTestApp } from '../testing/create-test-app';

/** The reason a workout was skipped comes back with the workout (#2492), in-memory adapters. */
describe('Skip reason on the workout (e2e, in-memory adapters)', () => {
  const base = '/programs/5-3-1';
  let app: NestFastifyApplication;
  let macrocycleId = '';

  const inject = (user: string, method: 'GET' | 'POST' | 'DELETE', url: string, body?: object) =>
    app.getHttpAdapter().getInstance().inject({
      method,
      url: `${base}${url}`,
      headers: { authorization: `Bearer ${user}`, ...(macrocycleId && { [MACROCYCLE_ID_HEADER]: macrocycleId }) },
      ...(body && { payload: body }),
    });
  const workout = async (user: string, num: number): Promise<WorkoutResponse> =>
    (await inject(user, 'GET', `/workouts/${num}`)).json<WorkoutResponse>();
  const skipUrl = (num: number) => `/macrocycles/1/workouts/${num}/skip`;

  beforeAll(async () => {
    app = await createTestApp();
    for (const user of ['skip-reason', 'skip-reason-other']) {
      expect((await inject(user, 'POST', '/macrocycles/initialize', { macrocycleDate: '2026-01-05' })).statusCode).toBe(201);
    }
    // Every skip below is this lifter's, and a write names the macrocycle its page shows (#1198).
    macrocycleId = (await workout('skip-reason', 1)).macrocycleId ?? '';
  });

  afterAll(async () => {
    await app.close();
  });

  it('carries the reason given, on that workout and for that lifter only, until the skip is undone', async () => {
    expect((await inject('skip-reason', 'POST', skipUrl(1), { reason: 'Travel' })).statusCode).toBe(204);

    expect(await workout('skip-reason', 1)).toMatchObject({ skipped: true, skipReason: 'Travel' });
    expect(await workout('skip-reason', 2)).not.toHaveProperty('skipReason');
    expect(await workout('skip-reason-other', 1)).not.toHaveProperty('skipReason');

    expect((await inject('skip-reason', 'DELETE', skipUrl(1))).statusCode).toBe(204);
    const undone = await workout('skip-reason', 1);
    expect(undone.skipped).toBe(false);
    expect(undone).not.toHaveProperty('skipReason');
  });

  // spec: requirement-320
  it('carries the reason from the list beside the note, and refuses a reason not on it', async () => {
    expect((await inject('skip-reason', 'POST', skipUrl(3), { reasonCode: 'excessive_fatigue', reason: 'Slept 4 hours' })).statusCode).toBe(204);
    expect(await workout('skip-reason', 3)).toMatchObject({ skipped: true, skipReasonCode: 'excessive_fatigue', skipReason: 'Slept 4 hours' });

    expect((await inject('skip-reason', 'POST', skipUrl(4), { reasonCode: 'illness' })).statusCode).toBe(204);
    const noNote = await workout('skip-reason', 4);
    expect(noNote).toMatchObject({ skipped: true, skipReasonCode: 'illness' });
    expect(noNote).not.toHaveProperty('skipReason');

    expect((await inject('skip-reason', 'POST', skipUrl(5), { reasonCode: 'hangover' })).statusCode).toBe(400);
    expect((await workout('skip-reason', 5)).skipped).toBe(false);
  });

  // spec: requirement-320
  it('reads a skip saved before the list with no reason and its text as the note', async () => {
    expect((await inject('skip-reason', 'POST', skipUrl(6), { reason: 'Travel' })).statusCode).toBe(204);
    const old = await workout('skip-reason', 6);
    expect(old).toMatchObject({ skipped: true, skipReason: 'Travel' });
    expect(old).not.toHaveProperty('skipReasonCode');
  });

  it('carries none when no reason was given', async () => {
    expect((await inject('skip-reason', 'POST', skipUrl(2), {})).statusCode).toBe(204);

    const skipped = await workout('skip-reason', 2);
    expect(skipped.skipped).toBe(true);
    expect(skipped).not.toHaveProperty('skipReason');
  });
});
