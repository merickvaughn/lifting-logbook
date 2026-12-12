import 'reflect-metadata';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { buildLiftRecordId } from '@lifting-logbook/core';
import type { MacrocycleDashboardResponse, WorkoutResponse } from '@lifting-logbook/types';
import { MACROCYCLE_ID_HEADER } from '@lifting-logbook/types/values';
import { IRepositoryFactory } from '../ports/factory';
import { REPOSITORY_FACTORY } from '../ports/tokens';
import { createTestApp } from '../testing/create-test-app';

/**
 * `DELETE /programs/:p/lift-records/:id` (#1496), in-memory adapters: how the complex card removes
 * a round. The macrocycle id checks it shares with every page write are in
 * macrocycle-id.e2e.spec.ts and macrocycle-history.e2e.spec.ts, and the Postgres run in
 * barbell-complex.db.e2e.spec.ts.
 */
describe('DELETE lift-records/:id (e2e, in-memory adapters)', () => {
  const PROGRAM = '5-3-1';
  const base = `/programs/${PROGRAM}`;
  let app: NestFastifyApplication;

  beforeAll(async () => {
    app = await createTestApp();
  });

  afterAll(async () => {
    await app.close();
  });

  /** Each test acts as its own users, so the in-memory store starts empty. */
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
    const id = (((await inject('GET', `${base}/workouts/1`)).json()) as WorkoutResponse).macrocycleId;
    if (typeof id !== 'string') throw new Error('the workout read returned no macrocycle id');
    const records = async () =>
      (
        await app
          .get<IRepositoryFactory>(REPOSITORY_FACTORY)
          .forUser({ id: user, email: `${user}@example.com`, provider: 'dev' })
      ).liftRecord.getLiftRecords(PROGRAM, 1);
    const log = async (setNum: number) => {
      const body = { macrocycleNum: 1, workoutNum: 1, date: '2026-01-05', lift: 'Squat', setNum, weight: 225, reps: 5 };
      const res = await inject('POST', `${base}/lift-records`, body, id);
      expect(res.statusCode).toBe(201);
      return (res.json() as { id: string }).id;
    };
    const remove = (recordId: string, macrocycleId: string | undefined = id) =>
      inject('DELETE', `${base}/lift-records/${encodeURIComponent(recordId)}`, undefined, macrocycleId);
    return { id, inject, records, log, remove };
  };

  it('answers 204 and removes only that set', async () => {
    const user = await as('delete-ok');
    const first = await user.log(1);
    await user.log(2);

    const res = await user.remove(first);

    expect(res.statusCode).toBe(204);
    expect((await user.records()).map((r) => r.setNum)).toEqual([2]);
    expect((await user.remove(first)).statusCode).toBe(404);
  });

  // #1996: a workout whose last set is deleted reads as not logged, not as an empty logged one.
  it('leaves the workout not logged once its last set is deleted', async () => {
    const user = await as('delete-last');
    const only = await user.log(1);
    const completed = async () => {
      const res = await user.inject('GET', `${base}/macrocycles/current`);
      expect(res.statusCode).toBe(200);
      return (res.json() as MacrocycleDashboardResponse).completedWorkoutNums;
    };
    expect(await completed()).toEqual([1]);

    expect((await user.remove(only)).statusCode).toBe(204);

    expect(await completed()).toEqual([]);
    expect(await user.records()).toEqual([]);
  });

  // #1996: an imported set deleted and logged again stays when its import is undone.
  it('keeps a set logged again under a deleted imported set’s key when the import is undone', async () => {
    const user = await as('delete-undo');
    const boundary = '----DeleteUndoBoundary';
    const csv = ['Program,Cycle #,Workout #,Date,Lift,Set #,Weight,Reps,Notes', `${PROGRAM},1,1,2026-01-05,Squat,1,225,5,`].join('\n');
    const commit = await app.getHttpAdapter().getInstance().inject({
      method: 'POST',
      url: `${base}/import?mode=commit&destination=lift-records`,
      headers: { 'content-type': `multipart/form-data; boundary=${boundary}`, authorization: 'Bearer delete-undo' },
      payload: [`--${boundary}`, 'Content-Disposition: form-data; name="file"; filename="upload.csv"', 'Content-Type: text/csv', '', csv, `--${boundary}--`].join('\r\n'),
    });
    expect(commit.statusCode).toBe(200);
    expect(commit.json()).toMatchObject({ created: 1 });
    const [imported] = await user.records();
    if (!imported) throw new Error('the import wrote no set');

    expect((await user.remove(buildLiftRecordId(PROGRAM, imported))).statusCode).toBe(204);
    // Logged again under the set's key: the import stored the catalog id.
    const again = { macrocycleNum: 1, workoutNum: 1, date: '2026-01-05', lift: imported.lift, setNum: 1, weight: 230, reps: 3 };
    expect((await user.inject('POST', `${base}/lift-records`, again, user.id)).statusCode).toBe(201);
    const undo = await user.inject('POST', `${base}/import/${(commit.json() as { batchId: string }).batchId}/undo`);

    expect(undo.statusCode).toBe(200);
    expect((await user.records()).map((r) => [r.setNum, r.weight, r.reps])).toEqual([[1, 230, 3]]);
  });

  it('answers 404 for an id with no set and for an id that is not a set id, removing nothing', async () => {
    const user = await as('delete-unknown');
    await user.log(1);

    expect((await user.remove(`${PROGRAM}-1-1-20260105-Squat-9`)).statusCode).toBe(404);
    expect((await user.remove('not-a-set-id')).statusCode).toBe(404);
    expect(await user.records()).toHaveLength(1);
  });

  it("doesn't delete another user's set, whichever macrocycle id it sends", async () => {
    const owner = await as('delete-owner');
    const other = await as('delete-other');
    const recordId = await owner.log(1);

    expect((await other.remove(recordId)).statusCode).toBe(404);
    const withOwnersId = await other.remove(recordId, owner.id);
    expect(withOwnersId.statusCode).toBe(404);
    expect(withOwnersId.json()).toMatchObject({ code: 'macrocycle-not-found' });
    expect(await owner.records()).toHaveLength(1);
  });
});
