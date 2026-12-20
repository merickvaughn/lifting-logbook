import 'reflect-metadata';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { estimateOneRepMax, floorToIncrement, LiftRecord } from '@lifting-logbook/core';
import { MissingTrainingMaxResponse } from '@lifting-logbook/types';
import { IRepositoryFactory, RepositoryBundle } from '../ports/factory';
import { REPOSITORY_FACTORY } from '../ports/tokens';
import { createTestApp } from '../testing/create-test-app';

/** Lifts with logged sets and no training max (#1246, #1269) and their dismissals (#1270), in-memory adapters. */
describe('GET /programs/:program/training-maxes/missing (e2e, in-memory adapters)', () => {
  const PROGRAM = '5-3-1';
  let app: NestFastifyApplication;
  let nextUser = 0;

  beforeAll(async () => {
    app = await createTestApp();
  });

  afterAll(async () => {
    await app.close();
  });

  const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
  const record = (fields: Partial<LiftRecord>): LiftRecord => ({
    program: PROGRAM,
    macrocycleNum: 1,
    workoutNum: 1,
    date: day('2026-11-03'),
    lift: 'Romanian Deadlift',
    setNum: 1,
    weight: 100,
    reps: 5,
    notes: '',
    ...fields,
  });

  /** A fresh user whose program has a Squat max and sets of Squat and Romanian Deadlift. */
  const seededUser = async () => {
    const user = `missing-max-e2e-${++nextUser}`;
    const repos: RepositoryBundle = await app
      .get<IRepositoryFactory>(REPOSITORY_FACTORY)
      .forUser({ id: user, email: `${user}@example.com`, provider: 'dev' });
    await repos.trainingMax.saveTrainingMaxes(PROGRAM, [{ lift: 'Squat', weight: 300, dateUpdated: day('2026-10-01') }]);
    await repos.liftRecord.appendLiftRecords(PROGRAM, [
      record({ setNum: 1 }),
      record({ setNum: 2, weight: 90 }),
      record({ lift: 'Squat', weight: 315, reps: 3 }),
    ]);
    const get = async (query = '', program = PROGRAM) => {
      const res = await app.getHttpAdapter().getInstance().inject({
        method: 'GET',
        url: `/programs/${program}/training-maxes/missing${query}`,
        headers: { authorization: `Bearer ${user}` },
      });
      expect(res.statusCode).toBe(200);
      return res.json<MissingTrainingMaxResponse[]>();
    };
    const dismissal = async (method: 'PUT' | 'DELETE', liftId: string, program = PROGRAM) => {
      const res = await app.getHttpAdapter().getInstance().inject({
        method,
        url: `/programs/${program}/training-maxes/missing/${liftId}/dismissal`,
        headers: { authorization: `Bearer ${user}` },
      });
      return res.statusCode;
    };
    return { user, repos, get, dismissal };
  };

  it('lists only the lift with no max, with an estimate from its best set', async () => {
    const { get } = await seededUser();

    expect(await get()).toEqual([
      {
        lift: 'Romanian Deadlift',
        name: 'Romanian Deadlift',
        liftId: 'romanian-deadlift',
        lastLoggedDate: '2026-11-03',
        setCount: 2,
        estimate: {
          weight: floorToIncrement(0.9 * estimateOneRepMax(100, 5)),
          unit: 'lbs',
          from: { date: '2026-11-03', weight: 100, reps: 5 },
        },
        dismissed: false,
      },
    ]);
  });

  it('names a lift its sets store by id, built-in or custom, and keeps `lift` as stored (#1290)', async () => {
    const { repos, get } = await seededUser();
    const custom = await repos.customLift.create({ name: 'Wide-Grip CBL Curls', classification: 'accessory' });
    await repos.liftRecord.appendLiftRecords(PROGRAM, [
      record({ lift: 'bench-press', workoutNum: 2 }),
      record({ lift: custom.id, workoutNum: 2 }),
    ]);

    const byLift = new Map((await get()).map((m) => [m.lift, m.name]));
    expect(byLift).toEqual(
      new Map([
        ['Romanian Deadlift', 'Romanian Deadlift'],
        ['bench-press', 'Bench Press'],
        [custom.id, 'Wide-Grip CBL Curls'],
      ]),
    );
  });

  // #1293: deleting a custom lift archives it (#1137), so its sets keep a name, not its UUID.
  it('names a deleted custom lift by its name, not its id (#1293)', async () => {
    const { user, repos, get } = await seededUser();
    const custom = await repos.customLift.create({ name: 'Wide-Grip CBL Curls', classification: 'accessory' });
    await repos.liftRecord.appendLiftRecords(PROGRAM, [record({ lift: custom.id, workoutNum: 2 })]);
    const res = await app.getHttpAdapter().getInstance().inject({
      method: 'DELETE',
      url: `/lifts/custom/${custom.id}`,
      headers: { authorization: `Bearer ${user}` },
    });
    expect(res.statusCode).toBe(204);
    expect(await repos.customLift.list()).toEqual([]);

    expect((await get()).find((m) => m.lift === custom.id)?.name).toBe('Wide-Grip CBL Curls');
  });

  it('narrows the list to the lifts asked for, by any spelling', async () => {
    const { get } = await seededUser();

    expect(await get('?lifts=Squat')).toEqual([]);
    expect((await get('?lifts=romanian-deadlift')).map((m) => m.lift)).toEqual(['Romanian Deadlift']);
    expect((await get('?lifts=Squat&lifts=Romanian%20Deadlift')).map((m) => m.lift)).toEqual(['Romanian Deadlift']);
  });

  it('drops a lift once it has a max', async () => {
    const { repos, get } = await seededUser();
    await repos.trainingMax.saveTrainingMaxes(PROGRAM, [
      { lift: 'Romanian Deadlift', weight: 100, dateUpdated: day('2026-11-04') },
    ]);

    expect(await get()).toEqual([]);
  });

  it('reads only the program asked for', async () => {
    const { get } = await seededUser();

    expect(await get('', 'leangains')).toEqual([]);
    expect(await get()).toHaveLength(1);
  });

  describe('PUT and DELETE /programs/:program/training-maxes/missing/:liftId/dismissal (#1270)', () => {
    it('marks the lift dismissed, and clears it again', async () => {
      const { get, dismissal } = await seededUser();

      expect(await dismissal('PUT', 'romanian-deadlift')).toBe(204);
      expect((await get()).map((m) => m.dismissed)).toEqual([true]);

      expect(await dismissal('DELETE', 'romanian-deadlift')).toBe(204);
      expect((await get()).map((m) => m.dismissed)).toEqual([false]);
    });

    it('keys the dismissal by lift id, whatever spelling the path uses', async () => {
      const { get, dismissal } = await seededUser();

      expect(await dismissal('PUT', 'Romanian%20Deadlift')).toBe(204);
      expect((await get()).map((m) => m.dismissed)).toEqual([true]);
      expect(await dismissal('DELETE', 'romanian-deadlift')).toBe(204);
      expect((await get()).map((m) => m.dismissed)).toEqual([false]);
    });

    it('takes back the exact id the list reports, stray spaces and all', async () => {
      const { repos, get, dismissal } = await seededUser();
      // A set saved before #898 trimmed lift names can still carry a trailing space.
      await repos.liftRecord.appendLiftRecords(PROGRAM, [record({ lift: 'Cable Curl ', date: day('2026-11-04') })]);
      const curl = (await get()).find((m) => m.lift === 'Cable Curl ');
      expect(curl?.liftId).toBe('Cable Curl ');

      expect(await dismissal('PUT', encodeURIComponent('Cable Curl '))).toBe(204);
      expect((await get()).find((m) => m.lift === 'Cable Curl ')?.dismissed).toBe(true);
    });

    it('answers 204 when repeated', async () => {
      const { get, dismissal } = await seededUser();

      expect(await dismissal('PUT', 'romanian-deadlift')).toBe(204);
      expect(await dismissal('PUT', 'romanian-deadlift')).toBe(204);
      expect((await get()).map((m) => m.dismissed)).toEqual([true]);
      expect(await dismissal('DELETE', 'romanian-deadlift')).toBe(204);
      expect(await dismissal('DELETE', 'romanian-deadlift')).toBe(204);
      expect((await get()).map((m) => m.dismissed)).toEqual([false]);
    });

    it('leaves the other programs alone', async () => {
      const { repos, get, dismissal } = await seededUser();
      await repos.liftRecord.appendLiftRecords('leangains', [record({ program: 'leangains' })]);

      expect(await dismissal('PUT', 'romanian-deadlift', 'leangains')).toBe(204);
      expect((await get()).map((m) => m.dismissed)).toEqual([false]);
      expect((await get('', 'leangains')).map((m) => m.dismissed)).toEqual([true]);
    });

    it('rejects a lift id that is blank or too long', async () => {
      const { dismissal } = await seededUser();

      expect(await dismissal('PUT', '%20')).toBe(400);
      // Fastify's default maxParamLength (100) turns this away before the controller sees it.
      expect(await dismissal('DELETE', 'x'.repeat(101))).toBe(404);
    });
  });
});
