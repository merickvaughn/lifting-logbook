import 'reflect-metadata';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import type { LiftRecordResponse, TrainingMaxHistoryEntryResponse, WorkoutResponse } from '@lifting-logbook/types';
import { MACROCYCLE_ID_HEADER } from '@lifting-logbook/types/values';
import { buildLiftRecordsPreImage } from '@lifting-logbook/core';
import { IRepositoryFactory } from '../ports/factory';
import { REPOSITORY_FACTORY } from '../ports/tokens';
import { createTestApp } from '../testing/create-test-app';

/**
 * Changing a logged workout's date moves its sets too (#1997), in-memory adapters. The Postgres
 * run, with the refused move rolling the override back, is in reschedule-logged-sets.db.e2e.spec.ts.
 */
describe('PATCH reschedule moves a logged workout’s sets (e2e, in-memory adapters)', () => {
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
    const log = async (workoutNum: number, date: string, setNum: number) => {
      const body = { macrocycleNum: 1, workoutNum, date, lift: 'Squat', setNum, weight: 225, reps: 5 };
      expect((await inject('POST', `${base}/lift-records`, body, id)).statusCode).toBe(201);
    };
    const reschedule = (workoutNum: number, newDate: string) =>
      inject('PATCH', `${base}/macrocycles/1/workouts/${workoutNum}/reschedule`, { newDate }, id);
    const records = async () =>
      ((await inject('GET', `${base}/lift-records`)).json() as LiftRecordResponse[]).map((r) => [
        r.workoutNum,
        r.date.slice(0, 10),
        r.setNum,
      ]);
    const workoutDate = async (workoutNum: number) =>
      ((await inject('GET', `${base}/workouts/${workoutNum}`)).json() as WorkoutResponse).date.slice(0, 10);
    const history = async () =>
      ((await inject('GET', `${base}/training-maxes/history`)).json() as { entries: TrainingMaxHistoryEntryResponse[] }).entries;
    const repos = await app
      .get<IRepositoryFactory>(REPOSITORY_FACTORY)
      .forUser({ id: user, email: `${user}@example.com`, provider: 'dev' });
    const undo = (batchId: string) => inject('POST', `${base}/import/${batchId}/undo`);
    return { log, reschedule, records, workoutDate, history, repos, undo };
  };

  it('lists the moved sets on the new date, and leaves other workouts’ sets alone', async () => {
    const user = await as('reschedule-moves-sets');
    await user.log(1, '2026-01-05', 1);
    await user.log(1, '2026-01-05', 2);
    await user.log(2, '2026-01-07', 1);
    const historyBefore = await user.history();

    expect((await user.reschedule(1, '2026-01-06')).statusCode).toBe(204);

    expect(await user.workoutDate(1)).toBe('2026-01-06');
    expect(await user.records()).toEqual(
      expect.arrayContaining([
        [1, '2026-01-06', 1],
        [1, '2026-01-06', 2],
        [2, '2026-01-07', 1],
      ]),
    );
    expect(await user.records()).toHaveLength(3);
    // Training-max history is written when a macrocycle closes, not by a workout, so it stays.
    expect(await user.history()).toEqual(historyBefore);
  });

  // #2801: an import names each set it created by a key that holds the set's date, so the move
  // rewrites those keys and undoing the import still finds the sets on their new day.
  it('undoing the import that created the moved sets still removes them', async () => {
    const user = await as('reschedule-undo-import');
    await user.log(1, '2026-01-05', 1);
    await user.log(1, '2026-01-05', 2);
    await user.log(2, '2026-01-07', 1);
    const imported = (await user.repos.liftRecord.getLiftRecords(PROGRAM, 1)).filter((r) => r.workoutNum === 1);
    await user.repos.importBatch.save({
      id: 'batch-reschedule',
      userId: 'reschedule-undo-import',
      program: PROGRAM,
      destination: 'lift-records',
      preImage: buildLiftRecordsPreImage(imported),
      createdAt: new Date(),
    });

    expect((await user.reschedule(1, '2026-01-06')).statusCode).toBe(204);
    expect((await user.undo('batch-reschedule')).statusCode).toBe(200);

    expect(await user.records()).toEqual([[2, '2026-01-07', 1]]);
  });

  it('still moves an unlogged workout, with no sets to move', async () => {
    const user = await as('reschedule-unlogged');
    expect((await user.reschedule(3, '2026-01-12')).statusCode).toBe(204);
    expect(await user.workoutDate(3)).toBe('2026-01-12');
    expect(await user.records()).toEqual([]);
  });

  it('refuses with 409 when the same set is logged on two dates, moving nothing', async () => {
    const user = await as('reschedule-collide');
    await user.log(1, '2026-01-05', 1);
    await user.log(1, '2026-01-06', 1);
    const before = await user.workoutDate(1);

    const res = await user.reschedule(1, '2026-01-08');

    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ code: 'workout-sets-collide' });
    expect(await user.records()).toEqual(
      expect.arrayContaining([
        [1, '2026-01-05', 1],
        [1, '2026-01-06', 1],
      ]),
    );
    expect(await user.workoutDate(1)).toBe(before);
  });
});
