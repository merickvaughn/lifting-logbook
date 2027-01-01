import 'reflect-metadata';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import type { MacrocycleDashboardResponse, WorkoutResponse } from '@lifting-logbook/types';
import { MACROCYCLE_ID_HEADER } from '@lifting-logbook/types/values';
import { createTestApp } from '../testing/create-test-app';

/**
 * The dashboard lists the workouts finished with Finish workout or End workout (#2850), so a client
 * can tell a started workout left unfinished and remind the lifter (#3395). Through the API and the
 * in-memory repositories.
 */
describe('Macrocycle dashboard finished workouts (e2e, in-memory adapters, #3395)', () => {
  const PROGRAM = '5-3-1';
  const base = `/programs/${PROGRAM}`;
  let app: NestFastifyApplication;

  beforeAll(async () => {
    app = await createTestApp();
  });

  afterAll(async () => {
    await app.close();
  });

  it('lists a finished workout and leaves a started, unfinished one out', async () => {
    const sent: { macrocycleId?: string } = {};
    const inject = (method: string, url: string, body?: unknown) =>
      app.getHttpAdapter().getInstance().inject({
        method: method as 'GET',
        url,
        headers: {
          authorization: 'Bearer dashboard-ended',
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
          ...(sent.macrocycleId === undefined ? {} : { [MACROCYCLE_ID_HEADER]: sent.macrocycleId }),
        },
        ...(body === undefined ? {} : { payload: JSON.stringify(body) }),
      });
    expect((await inject('POST', `${base}/macrocycles/initialize`, { macrocycleDate: '2026-01-05' })).statusCode).toBe(201);

    for (const workoutNum of [1, 2]) {
      const workout = (await inject('GET', `${base}/workouts/${workoutNum}`)).json() as WorkoutResponse;
      sent.macrocycleId = workout.macrocycleId;
      const [first] = workout.lifts;
      if (!first) throw new Error(`Test setup: workout ${workoutNum} plans no lift`);
      const logged = await inject('POST', `${base}/lift-records`, {
        macrocycleNum: 1,
        workoutNum,
        date: '2026-01-05',
        lift: first.lift,
        setNum: 1,
        weight: 100,
        reps: 5,
      });
      expect(logged.statusCode).toBe(201);
    }
    // Workout 1 finished; workout 2 started and left.
    expect((await inject('PUT', `${base}/macrocycles/1/workouts/1/end`)).statusCode).toBe(204);

    const res = await inject('GET', `${base}/macrocycles/current`);
    expect(res.statusCode).toBe(200);
    const dashboard = res.json() as MacrocycleDashboardResponse;

    expect(dashboard.completedWorkoutNums).toEqual([1, 2]);
    expect(dashboard.endedWorkoutNums).toEqual([1]);
  });
});
