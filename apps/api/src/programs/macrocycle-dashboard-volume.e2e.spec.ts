import 'reflect-metadata';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import type { MacrocycleDashboardResponse, WorkoutResponse } from '@lifting-logbook/types';
import { MACROCYCLE_ID_HEADER } from '@lifting-logbook/types/values';
import { createTestApp } from '../testing/create-test-app';

/**
 * The dashboard sends each workout's lift overrides and the macrocycle's logged sets counted per
 * workout and lift (#1019), which the web applies to its cards and weekly Planned / Done counts.
 * Through the API and the in-memory repositories; the Postgres queries are in
 * lift-record.repository.db.e2e.spec.ts and workout-lift-override.repository.db.e2e.spec.ts.
 */
describe('Macrocycle dashboard overrides and set counts (e2e, in-memory adapters, #1019)', () => {
  const PROGRAM = '5-3-1';
  const base = `/programs/${PROGRAM}`;
  let app: NestFastifyApplication;

  beforeAll(async () => {
    app = await createTestApp();
  });

  afterAll(async () => {
    await app.close();
  });

  it('lists a workout’s overrides in write order and counts its logged sets per lift', async () => {
    const sent: { macrocycleId?: string } = {};
    const inject = (method: string, url: string, body?: unknown) =>
      app.getHttpAdapter().getInstance().inject({
        method: method as 'GET',
        url,
        headers: {
          authorization: 'Bearer dashboard-volume',
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
          ...(sent.macrocycleId === undefined ? {} : { [MACROCYCLE_ID_HEADER]: sent.macrocycleId }),
        },
        ...(body === undefined ? {} : { payload: JSON.stringify(body) }),
      });
    expect((await inject('POST', `${base}/macrocycles/initialize`, { macrocycleDate: '2026-01-05' })).statusCode).toBe(201);
    const workout = (await inject('GET', `${base}/workouts/1`)).json() as WorkoutResponse;
    sent.macrocycleId = workout.macrocycleId;
    const [first] = workout.lifts;
    if (!first) throw new Error('Test setup: workout 1 plans no lift');

    // Two sets of the day's first lift, then swap it, then add a lift.
    for (const setNum of [1, 2]) {
      const res = await inject('POST', `${base}/lift-records`, {
        macrocycleNum: 1,
        workoutNum: 1,
        date: '2026-01-05',
        lift: first.lift,
        setNum,
        weight: 100,
        reps: 5,
      });
      expect(res.statusCode).toBe(201);
    }
    const overrides = `${base}/macrocycles/1/workouts/1/lift-overrides`;
    expect((await inject('POST', overrides, { action: 'replace', lift: first.lift, replacedBy: 'Box Squat' })).statusCode).toBe(201);
    expect((await inject('POST', overrides, { action: 'add', lift: 'Chin-up' })).statusCode).toBe(201);

    const res = await inject('GET', `${base}/macrocycles/current`);
    expect(res.statusCode).toBe(200);
    const dashboard = res.json() as MacrocycleDashboardResponse;

    expect(dashboard.liftOverrides).toEqual({
      1: [
        expect.objectContaining({ action: 'replace', lift: first.lift, replacedBy: 'Box Squat' }),
        expect.objectContaining({ action: 'add', lift: 'Chin-up' }),
      ],
    });
    // Counted under the lift as stored: the web regroups them under the swap.
    expect(dashboard.loggedSetCounts).toEqual([
      { workoutNum: 1, lift: first.lift, occurrence: 0, inComplex: false, sets: 2 },
    ]);
    expect(dashboard.completedWorkoutNums).toEqual([1]);
  });
});
