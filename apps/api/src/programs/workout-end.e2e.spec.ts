import 'reflect-metadata';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import type { WorkoutResponse } from '@lifting-logbook/types';
import { MACROCYCLE_ID_HEADER } from '@lifting-logbook/types/values';
import { createTestApp } from '../testing/create-test-app';

/**
 * A workout's end mark (#2850, part of #2797), in-memory adapters: `PUT` and `DELETE
 * /programs/:p/macrocycles/:n/workouts/:w/end`, `ended` on the workout read, and deleting a
 * workout's last set clearing the mark. The table's backfill, row-level security and renumbering
 * run against Postgres in workout-end-mark.db.e2e.spec.ts.
 */
describe('workout end mark (e2e, in-memory adapters)', () => {
  const PROGRAM = '5-3-1';
  const base = `/programs/${PROGRAM}`;
  let app: NestFastifyApplication;

  beforeAll(async () => {
    app = await createTestApp();
  });

  afterAll(async () => {
    await app.close();
  });

  /** Each test acts as its own user, so the in-memory store starts empty. */
  const as = async (user: string) => {
    const inject = (method: string, url: string, body?: unknown, macrocycleId?: string) =>
      app.getHttpAdapter().getInstance().inject({
        method: method as 'GET',
        url,
        headers: {
          authorization: `Bearer ${user}`,
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
          ...(macrocycleId === undefined ? {} : { [MACROCYCLE_ID_HEADER]: macrocycleId }),
        },
        ...(body === undefined ? {} : { payload: JSON.stringify(body) }),
      });
    expect((await inject('POST', `${base}/macrocycles/initialize`, { macrocycleDate: '2026-01-05' })).statusCode).toBe(201);
    const id = ((await inject('GET', `${base}/workouts/1`)).json() as WorkoutResponse).macrocycleId;
    if (typeof id !== 'string') throw new Error('the workout read returned no macrocycle id');
    const workout = async (workoutNum = 1) => {
      const res = await inject('GET', `${base}/workouts/${workoutNum}`);
      expect(res.statusCode).toBe(200);
      return res.json() as WorkoutResponse;
    };
    const end = (workoutNum = 1, method: 'PUT' | 'DELETE' = 'PUT', macrocycleNum = 1) =>
      inject(method, `${base}/macrocycles/${macrocycleNum}/workouts/${workoutNum}/end`, undefined, id);
    const log = async (setNum: number) => {
      const body = { macrocycleNum: 1, workoutNum: 1, date: '2026-01-05', lift: 'Squat', setNum, weight: 225, reps: 5 };
      const res = await inject('POST', `${base}/lift-records`, body, id);
      expect(res.statusCode).toBe(201);
      return (res.json() as { id: string }).id;
    };
    const remove = (recordId: string) => inject('DELETE', `${base}/lift-records/${encodeURIComponent(recordId)}`, undefined, id);
    return { workout, end, log, remove };
  };

  it('reads a workout as not ended until it is marked, and again once the mark is cleared', async () => {
    const user = await as('end-mark');
    await user.log(1);
    expect((await user.workout()).ended).toBe(false);

    expect((await user.end()).statusCode).toBe(204);
    expect((await user.workout()).ended).toBe(true);
    // Marking it again keeps it ended.
    expect((await user.end()).statusCode).toBe(204);
    expect((await user.workout()).ended).toBe(true);
    // Only that workout.
    expect((await user.workout(2)).ended).toBe(false);

    expect((await user.end(1, 'DELETE')).statusCode).toBe(204);
    expect((await user.workout()).ended).toBe(false);
  });

  it('refuses a workout past the program and a macrocycle that is not the active one', async () => {
    const user = await as('end-mark-bounds');
    expect((await user.end(9999)).statusCode).toBe(400);
    expect((await user.end(1, 'PUT', 0)).statusCode).toBe(400);
    expect((await user.end(1, 'PUT', 2)).statusCode).not.toBe(204);
  });

  it('clears the mark when the last set of the workout is deleted, and not before', async () => {
    const user = await as('end-mark-delete');
    const first = await user.log(1);
    const second = await user.log(2);
    await user.end();

    expect((await user.remove(first)).statusCode).toBe(204);
    expect((await user.workout()).ended).toBe(true);

    expect((await user.remove(second)).statusCode).toBe(204);
    expect((await user.workout()).ended).toBe(false);
  });
});
