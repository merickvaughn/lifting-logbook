import 'reflect-metadata';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import type {
  MacrocycleDashboardResponse,
  NextMacrocycleResponse,
  StartNextMacrocycleRequest,
  StartNextMacrocycleResponse,
  TrainingMaxResponse,
} from '@lifting-logbook/types';
import { IRepositoryFactory, RepositoryBundle } from '../ports/factory';
import { REPOSITORY_FACTORY } from '../ports/tokens';
import { createTestApp } from '../testing/create-test-app';

/** GET and POST /macrocycles/next (#2316), in-memory adapters. */
describe('/macrocycles/next (e2e, in-memory adapters)', () => {
  let app: NestFastifyApplication;
  let nextUser = 0;

  beforeAll(async () => {
    app = await createTestApp();
  });

  afterAll(async () => {
    await app.close();
  });

  const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

  /**
   * A fresh user on 5/3/1, Macrocycle 1 started 2026-09-07, with its four maxes and an AMRAP top
   * set of Squat that raises its max when the macrocycle ends. RPT has an older Bench Press and a Barbell Row; PPL alone has a Romanian Deadlift.
   */
  const seededUser = async () => {
    const user = `next-macrocycle-e2e-${++nextUser}`;
    const repos: RepositoryBundle = await app
      .get<IRepositoryFactory>(REPOSITORY_FACTORY)
      .forUser({ id: user, email: `${user}@example.com`, provider: 'dev' });
    const call = async (method: 'GET' | 'POST' | 'PATCH', url: string, payload?: unknown) => {
      const res = await app.getHttpAdapter().getInstance().inject({
        method,
        url,
        headers: { authorization: `Bearer ${user}`, ...(payload ? { 'content-type': 'application/json' } : {}) },
        ...(payload ? { payload: JSON.stringify(payload) } : {}),
      });
      return { status: res.statusCode, body: res.body ? res.json() : undefined };
    };
    expect((await call('POST', '/programs/5-3-1/macrocycles/initialize', { macrocycleDate: '2026-09-07' })).status).toBe(201);
    await repos.userSettings.upsertSettings({ activeProgram: '5-3-1' });
    await repos.trainingMax.saveTrainingMaxes('5-3-1', [
      { lift: 'Squat', weight: 300, dateUpdated: day('2026-09-01') },
      { lift: 'Bench Press', weight: 200, dateUpdated: day('2026-09-01') },
      { lift: 'Deadlift', weight: 400, dateUpdated: day('2026-09-01') },
      { lift: 'Overhead Press', weight: 130, dateUpdated: day('2026-09-01') },
    ]);
    await repos.trainingMax.saveTrainingMaxes('rpt', [
      { lift: 'Bench Press', weight: 180, dateUpdated: day('2026-01-01') },
      { lift: 'Barbell Row', weight: 150, dateUpdated: day('2026-08-01') },
    ]);
    await repos.trainingMax.saveTrainingMaxes('ppl', [
      { lift: 'Romanian Deadlift', weight: 225, dateUpdated: day('2026-07-01') },
    ]);
    await repos.liftRecord.appendLiftRecords('5-3-1', [
      {
        program: '5-3-1',
        macrocycleNum: 1,
        workoutNum: 1,
        date: day('2026-09-07'),
        lift: 'Squat',
        setNum: 3,
        weight: 310,
        reps: 6,
        notes: '',
      },
    ]);
    const preview = async (program: string, from = '5-3-1') => {
      const res = await call('GET', `/macrocycles/next?program=${program}&from=${from}`);
      expect(res.status).toBe(200);
      return res.body as NextMacrocycleResponse;
    };
    const start = (body: StartNextMacrocycleRequest) => call('POST', '/macrocycles/next', body);
    const maxes = async (program: string) =>
      ((await call('GET', `/programs/${program}/training-maxes`)).body as TrainingMaxResponse[])
        .map(({ lift, weight }) => ({ lift, weight }))
        .sort((a, b) => a.lift.localeCompare(b.lift));
    const current = (program: string) => call('GET', `/programs/${program}/macrocycles/current`);
    return { repos, call, preview, start, maxes, current };
  };

  it('suggests each lift from the newest max in any program and names where it came from', async () => {
    const { preview } = await seededUser();

    const res = await preview('rpt');

    expect(res.program).toBe('rpt');
    expect(res.ending).toEqual({ program: '5-3-1', macrocycleNum: 1 });
    const byLift = new Map(res.maxes.map((m) => [m.lift, m]));
    // The ending macrocycle's recalculation is newer than RPT's own Bench Press.
    expect(byLift.get('Bench Press')).toMatchObject({
      stored: 180,
      suggested: { source: { kind: 'recalculated', program: '5-3-1', macrocycleNum: 1 } },
    });
    expect(byLift.get('Squat')?.suggested?.source.kind).toBe('recalculated');
    // A lift only another program has a max for comes from that program, dated.
    expect(byLift.get('Romanian Deadlift')).toEqual({
      lift: 'Romanian Deadlift',
      name: 'Romanian Deadlift',
      stored: null,
      suggested: { weight: 225, source: { kind: 'stored', program: 'ppl', date: '2026-07-01' } },
      unit: 'lbs',
    });
    expect(byLift.get('Barbell Row')?.suggested).toEqual({
      weight: 150,
      source: { kind: 'stored', program: 'rpt', date: '2026-08-01' },
    });
    // A lift no program has a max for is listed with nothing to suggest.
    expect(byLift.get('Calf Raises')).toMatchObject({ stored: null, suggested: null });
  });

  it('writes nothing', async () => {
    const { repos, call, preview } = await seededUser();
    const snapshot = async () => ({
      maxes: await repos.trainingMax.getAllTrainingMaxes(),
      history: (await call('GET', '/programs/5-3-1/training-maxes/history')).body,
      macrocycles: (await call('GET', '/programs/5-3-1/macrocycles')).body,
      dashboard: (await call('GET', '/programs/5-3-1/macrocycles/current')).body,
    });
    const before = await snapshot();

    await preview('rpt');
    await preview('5-3-1');

    expect(await snapshot()).toEqual(before);
  });

  it('suggests, for the same program, exactly the maxes the start then stores', async () => {
    const { preview, start, maxes } = await seededUser();
    const suggested = (await preview('5-3-1')).maxes
      .map((m) => ({ lift: m.lift, weight: m.suggested?.weight }))
      .sort((a, b) => a.lift.localeCompare(b.lift));

    const res = await start({ fromProgram: '5-3-1', program: '5-3-1', macrocycleDate: '2026-12-14' });

    expect(res.status).toBe(201);
    // The recalculation moved Squat, so this compares new maxes, not the unchanged stored ones.
    expect(suggested.find((m) => m.lift === 'Squat')?.weight).toBe(315);
    expect(await maxes('5-3-1')).toEqual(suggested);
  });

  it('starts the same program as POST /programs/:program/macrocycles does', async () => {
    const viaNext = await seededUser();
    const viaOld = await seededUser();

    const next = await viaNext.start({
      fromProgram: '5-3-1',
      program: '5-3-1',
      macrocycleDate: '2026-12-14',
      expectedMacrocycleNum: 1,
    });
    const old = await viaOld.call('POST', '/programs/5-3-1/macrocycles', {
      macrocycleDate: '2026-12-14',
      expectedMacrocycleNum: 1,
    });

    expect(next.status).toBe(201);
    const nextBody = next.body as StartNextMacrocycleResponse;
    const oldBody = old.body as MacrocycleDashboardResponse;
    expect(nextBody.activeProgram).toBe('5-3-1');
    expect(nextBody.dashboard.macrocycleNum).toBe(oldBody.macrocycleNum);
    expect(nextBody.dashboard.macrocycleStartDate.slice(0, 10)).toBe('2026-12-14');
    expect(nextBody.dashboard.macrocycleStartDate).toBe(oldBody.macrocycleStartDate);
    expect(await viaNext.maxes('5-3-1')).toEqual(await viaOld.maxes('5-3-1'));
  });

  it('ends the active program and starts another on the given date with the chosen maxes', async () => {
    const { repos, preview, start, maxes, current } = await seededUser();
    const recalculated = (await preview('5-3-1')).maxes
      .map((m) => ({ lift: m.lift, weight: m.suggested?.weight }))
      .sort((a, b) => a.lift.localeCompare(b.lift));

    const res = await start({
      fromProgram: '5-3-1',
      program: 'rpt',
      macrocycleDate: '2026-12-14',
      expectedMacrocycleNum: 1,
      trainingMaxes: [
        { lift: 'Romanian Deadlift', weight: 230, unit: 'lbs' },
        { lift: 'Bench Press', weight: 210, unit: 'lbs' },
      ],
    });

    expect(res.status).toBe(201);
    const body = res.body as StartNextMacrocycleResponse;
    expect(body.activeProgram).toBe('rpt');
    expect(body.dashboard).toMatchObject({ program: 'rpt', macrocycleNum: 1 });
    expect(body.dashboard.macrocycleStartDate.slice(0, 10)).toBe('2026-12-14');
    expect((await current('5-3-1')).status).toBe(404);
    expect((await current('rpt')).status).toBe(200);
    expect((await repos.userSettings.getSettings()).activeProgram).toBe('rpt');
    expect(await maxes('rpt')).toEqual(
      expect.arrayContaining([
        { lift: 'Romanian Deadlift', weight: 230 },
        { lift: 'Bench Press', weight: 210 },
        { lift: 'Barbell Row', weight: 150 },
      ]),
    );
    // The ended macrocycle is closed, and its maxes were recalculated as ending one recalculates them.
    const rows = await repos.macrocycle.list('5-3-1');
    expect(rows).toHaveLength(1);
    expect(rows[0]?.endDate).not.toBeNull();
    expect(await maxes('5-3-1')).toEqual(recalculated);
  });

  it('refuses a stale expected macrocycle and writes nothing', async () => {
    const { repos, start, maxes, current } = await seededUser();
    const before = await maxes('5-3-1');

    const res = await start({
      fromProgram: '5-3-1',
      program: 'rpt',
      macrocycleDate: '2026-12-14',
      expectedMacrocycleNum: 7,
    });

    expect(res.status).toBe(409);
    expect((res.body as { code: string }).code).toBe('macrocycle-not-current');
    expect((await current('5-3-1')).status).toBe(200);
    expect((await current('rpt')).status).toBe(404);
    expect(await maxes('5-3-1')).toEqual(before);
    expect((await repos.userSettings.getSettings()).activeProgram).toBe('5-3-1');
  });

  it('refuses the reserved non-cycle program and a malformed program id', async () => {
    const { call, start } = await seededUser();

    expect((await start({ fromProgram: '5-3-1', program: 'non-cycle', macrocycleDate: '2026-12-14' })).status).toBe(400);
    expect((await call('GET', '/macrocycles/next?program=rpt&from=no%20spaces')).status).toBe(400);
    expect((await call('GET', '/macrocycles/next?program=rpt')).status).toBe(400);
  });
});
