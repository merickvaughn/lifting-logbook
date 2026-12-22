import 'reflect-metadata';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { PRESET_BASE_SPECS, programWorkoutKeys, withMacrocycleLength } from '@lifting-logbook/core';
import { MACROCYCLE_ID_HEADER } from '@lifting-logbook/types/values';
import type {
  MacrocycleDashboardResponse,
  MacrocycleSummaryResponse,
  NextMacrocycleResponse,
  StartNextMacrocycleRequest,
  StartNextMacrocycleResponse,
  TrainingMaxResponse,
  WorkoutResponse,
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
    const call = async (method: 'GET' | 'POST' | 'PATCH', url: string, payload?: unknown, headers: Record<string, string> = {}) => {
      const res = await app.getHttpAdapter().getInstance().inject({
        method,
        url,
        headers: { authorization: `Bearer ${user}`, ...(payload ? { 'content-type': 'application/json' } : {}), ...headers },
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
    // 5/3/1's Bench Press, which the end leaves, is newer than RPT's own.
    expect(byLift.get('Bench Press')).toMatchObject({
      stored: 180,
      suggested: { weight: 200, source: { kind: 'stored', program: '5-3-1', date: '2026-09-01' } },
    });
    // The end moves Squat, so its recalculation beats every stored Squat.
    expect(byLift.get('Squat')?.suggested).toEqual({
      weight: 315,
      source: { kind: 'recalculated', program: '5-3-1', macrocycleNum: 1 },
    });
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
    // A lift RPT plans and no program has a max for is listed with nothing to suggest.
    const seeded = new Set(['Squat', 'Bench Press', 'Deadlift', 'Overhead Press', 'Barbell Row', 'Romanian Deadlift']);
    const unseeded = res.maxes.filter((m) => !seeded.has(m.lift));
    expect(unseeded.length).toBeGreaterThan(0);
    for (const m of unseeded) expect(m).toMatchObject({ stored: null, suggested: null });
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

    const res = await start({
      fromProgram: '5-3-1',
      program: '5-3-1',
      macrocycleDate: '2026-12-14',
      expectedMacrocycleNum: 1,
    });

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

  it.each(['5-3-1', 'rpt'])('says how the macrocycle it ends closed, starting %s (#2457)', async (program) => {
    const { repos, call, start } = await seededUser();

    const first = (await start({ fromProgram: '5-3-1', program, macrocycleDate: '2026-12-14', expectedMacrocycleNum: 1 }))
      .body as StartNextMacrocycleResponse;

    // One workout logged, so it closes as abandoned, which is what the list then shows.
    expect(first.endedStatus).toBe('abandoned');
    const listed = (await call('GET', '/programs/5-3-1/macrocycles')).body as { macrocycleNum: number; status: string }[];
    expect(listed.find((m) => m.macrocycleNum === 1)?.status).toBe('abandoned');

    // A status the lifter chose stays, whatever was logged.
    const current = (await repos.macrocycle.list(program)).find((m) => m.status === 'in-progress')!;
    await repos.macrocycle.update(current.id, { status: 'completed', statusChosen: true });
    const second = await start({
      fromProgram: program,
      program,
      macrocycleDate: '2027-03-15',
      expectedMacrocycleNum: first.dashboard.macrocycleNum,
    });
    expect((second.body as StartNextMacrocycleResponse).endedStatus).toBe('completed');
  });

  it('sends no status when the program left had no macrocycle to end (#2457)', async () => {
    const { repos, start } = await seededUser();
    await repos.macrocycleDashboard.deleteMacrocycleDashboard('5-3-1');

    const res = await start({ fromProgram: '5-3-1', program: 'rpt', macrocycleDate: '2026-12-14' });

    expect(res.status).toBe(201);
    expect((res.body as StartNextMacrocycleResponse).endedStatus).toBeNull();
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

  it('ranks only a max the end moves as recalculated', async () => {
    const { preview } = await seededUser();

    const byLift = new Map((await preview('5-3-1')).maxes.map((m) => [m.lift, m]));

    // Squat's AMRAP set moves it; Deadlift has no sets, so the end leaves it as stored.
    expect(byLift.get('Squat')?.suggested?.source.kind).toBe('recalculated');
    expect(byLift.get('Deadlift')?.suggested).toEqual({
      weight: 400,
      source: { kind: 'stored', program: '5-3-1', date: '2026-09-01' },
    });
  });

  it('stores a chosen max in place of the recalculation, as one history entry dated the start', async () => {
    const { repos, start } = await seededUser();

    const res = await start({
      fromProgram: '5-3-1',
      program: '5-3-1',
      macrocycleDate: '2026-12-14',
      expectedMacrocycleNum: 1,
      trainingMaxes: [
        { lift: 'Squat', weight: 999, unit: 'lbs' },
        { lift: 'Squat', weight: 320, unit: 'lbs' },
      ],
    });

    expect(res.status).toBe(201);
    const squat = (await repos.trainingMax.getTrainingMaxes('5-3-1')).find((m) => m.lift === 'Squat');
    // The last choice for a lift wins, and it is dated the start, so sets logged from then move it.
    expect(squat).toMatchObject({ weight: 320, dateUpdated: day('2026-12-14') });
    const history = (await repos.trainingMaxHistory.getHistory('5-3-1')).filter((e) => e.lift === 'Squat');
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({ weight: 320, date: day('2026-12-14') });
  });

  it("ends the started program's own current macrocycle only when the request names it", async () => {
    const { call, preview, start, current } = await seededUser();
    // The lifter left RPT without ending its macrocycle.
    expect((await call('POST', '/programs/rpt/macrocycles/initialize', { macrocycleDate: '2026-10-05' })).status).toBe(201);

    expect((await preview('rpt')).alsoEnding).toEqual({ program: 'rpt', macrocycleNum: 1 });
    const body: StartNextMacrocycleRequest = {
      fromProgram: '5-3-1',
      program: 'rpt',
      macrocycleDate: '2026-12-14',
      expectedMacrocycleNum: 1,
    };
    const unnamed = await start(body);
    expect(unnamed.status).toBe(409);
    expect(unnamed.body).toMatchObject({ code: 'macrocycle-not-current', macrocycleNum: 1 });
    expect((await current('5-3-1')).status).toBe(200);

    const named = await start({ ...body, expectedTargetMacrocycleNum: 1 });
    expect(named.status).toBe(201);
    expect((named.body as StartNextMacrocycleResponse).dashboard).toMatchObject({ program: 'rpt', macrocycleNum: 2 });
    expect((await current('5-3-1')).status).toBe(404);
  });

  it('refuses a request that expects a macrocycle when none is current, or another active program', async () => {
    const { repos, start } = await seededUser();

    const noneCurrent = await start({
      fromProgram: '5-3-1',
      program: 'rpt',
      macrocycleDate: '2026-12-14',
      expectedMacrocycleNum: 1,
      expectedTargetMacrocycleNum: 1,
    });
    expect(noneCurrent.status).toBe(409);
    expect(noneCurrent.body).toMatchObject({ code: 'macrocycle-not-current', macrocycleNum: null });

    await repos.userSettings.upsertSettings({ activeProgram: 'rpt' });
    const moved = await start({
      fromProgram: '5-3-1',
      program: 'rpt',
      macrocycleDate: '2026-12-14',
      expectedMacrocycleNum: 1,
    });
    expect(moved.status).toBe(409);
    expect((moved.body as { code: string }).code).toBe('data-changed');
    expect((await repos.macrocycle.list('5-3-1'))[0]?.endDate).toBeNull();
  });

  it('refuses, writing nothing, when another request ended the macrocycle first', async () => {
    const { repos, start, maxes, current } = await seededUser();
    const before = await maxes('5-3-1');
    // What the second of two simultaneous switches finds once the first has committed.
    jest.spyOn(repos.macrocycleDashboard, 'deleteMacrocycleDashboard').mockResolvedValueOnce(false);

    const res = await start({ fromProgram: '5-3-1', program: 'rpt', macrocycleDate: '2026-12-14', expectedMacrocycleNum: 1 });

    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({ code: 'macrocycle-not-current', macrocycleNum: null });
    expect((await current('rpt')).status).toBe(404);
    expect(await maxes('5-3-1')).toEqual(before);
    expect((await repos.macrocycle.list('5-3-1'))[0]?.endDate).toBeNull();
    jest.restoreAllMocks();
  });

  describe('a length chosen for the macrocycle (#2675)', () => {
    const fiveThreeOne = PRESET_BASE_SPECS['5-3-1'] ?? [];
    const workoutsIn = (program: string, lengthWeeks: number) =>
      programWorkoutKeys(program, withMacrocycleLength(PRESET_BASE_SPECS[program] ?? [], lengthWeeks)).length;

    it('schedules that many weeks: its workouts, dashboard and history read it back', async () => {
      const { repos, start, current, call } = await seededUser();
      await repos.userSettings.upsertSettings({ workoutSchedule: { type: 'fixed', days: [0, 2, 4] } });
      const res = await start({
        fromProgram: '5-3-1',
        program: '5-3-1',
        macrocycleDate: '2026-12-07',
        expectedMacrocycleNum: 1,
        lengthWeeks: 6,
      });
      expect(res.status).toBe(201);
      expect((res.body as StartNextMacrocycleResponse).dashboard.lengthWeeks).toBe(6);

      const dashboard = (await current('5-3-1')).body as MacrocycleDashboardResponse;
      expect(dashboard.lengthWeeks).toBe(6);
      expect(dashboard.weeks.map((w) => w.week)).toEqual([1, 2, 3, 4, 5, 6]);
      const count = workoutsIn('5-3-1', 6);
      expect(count).toBeLessThan(programWorkoutKeys('5-3-1', fiveThreeOne).length);
      // The schedule dates exactly the chosen weeks' workouts, and nothing past them.
      const scheduled = await repos.macrocycleScheduledWorkout.getScheduledWorkouts('5-3-1', 2);
      expect(scheduled.map((s) => s.workoutNum)).toEqual(Array.from({ length: count }, (_, i) => i + 1));
      expect((await call('GET', `/programs/5-3-1/workouts/${count}`)).status).toBe(200);
      expect((await call('GET', `/programs/5-3-1/workouts/${count + 1}`)).status).toBe(400);

      const history = (await call('GET', '/programs/5-3-1/macrocycles')).body as MacrocycleSummaryResponse[];
      expect(history.map((m) => [m.macrocycleNum, m.lengthWeeks])).toEqual([
        [1, undefined],
        [2, 6],
      ]);
    });

    it('runs past the program length for a repeating program', async () => {
      const { start, current, call } = await seededUser();
      const res = await start({ fromProgram: '5-3-1', program: 'leangains', macrocycleDate: '2026-12-07', expectedMacrocycleNum: 1, lengthWeeks: 16 });
      expect(res.status).toBe(201);
      expect(((await current('leangains')).body as MacrocycleDashboardResponse).lengthWeeks).toBe(16);
      const count = workoutsIn('leangains', 16);
      expect(count).toBeGreaterThan(workoutsIn('leangains', 12));
      expect((await call('GET', `/programs/leangains/workouts/${count}`)).status).toBe(200);
    });

    it('changes the lifts of a workout past the program length', async () => {
      const { repos, start, call } = await seededUser();
      expect((await start({ fromProgram: '5-3-1', program: 'leangains', macrocycleDate: '2026-12-07', expectedMacrocycleNum: 1, lengthWeeks: 16 })).status).toBe(201);
      const last = workoutsIn('leangains', 16);
      const workout = `/programs/leangains/workouts/${last}`;
      const lift = ((await call('GET', workout)).body as WorkoutResponse).lifts[0]?.lift;
      expect(lift).toBeDefined();
      // Read against the program's own 12 weeks, this day had no lifts to remove (#2675 review).
      const overrides = `/programs/leangains/macrocycles/1/workouts/${last}/lift-overrides`;
      const id = (await repos.macrocycle.findByNumber('leangains', 1))?.id ?? '';
      const removed = await call('POST', overrides, { action: 'remove', lift, occurrence: 0 }, { [MACROCYCLE_ID_HEADER]: id });
      expect(removed.status).toBe(201);
      const after = ((await call('GET', workout)).body as WorkoutResponse).lifts.map((l) => l.lift);
      expect(after).not.toContain(lift);
    });

    it('leaves a macrocycle started without one at its program length', async () => {
      const { start, current } = await seededUser();
      expect((await start({ fromProgram: '5-3-1', program: '5-3-1', macrocycleDate: '2026-12-07', expectedMacrocycleNum: 1 })).status).toBe(201);
      expect(((await current('5-3-1')).body as MacrocycleDashboardResponse).lengthWeeks).toBeUndefined();
    });

    it('closes the macrocycle at its own length', async () => {
      const { repos, start, call } = await seededUser();
      expect((await start({ fromProgram: '5-3-1', program: '5-3-1', macrocycleDate: '2026-12-07', expectedMacrocycleNum: 1, lengthWeeks: 3 })).status).toBe(201);
      // Every workout of the one 3-week mesocycle logged: complete at 3 weeks, not at 12.
      const count = workoutsIn('5-3-1', 3);
      await repos.liftRecord.appendLiftRecords(
        '5-3-1',
        Array.from({ length: count }, (_, i) => ({
          program: '5-3-1',
          macrocycleNum: 2,
          workoutNum: i + 1,
          date: day('2026-12-08'),
          lift: 'Squat',
          setNum: 1,
          weight: 200,
          reps: 5,
          notes: '',
        })),
      );
      expect((await start({ fromProgram: '5-3-1', program: '5-3-1', macrocycleDate: '2027-01-04', expectedMacrocycleNum: 2 })).status).toBe(201);
      const history = (await call('GET', '/programs/5-3-1/macrocycles')).body as MacrocycleSummaryResponse[];
      expect(history.find((m) => m.macrocycleNum === 2)?.status).toBe('completed');
    });

    it('refuses a length below a mesocycle, past 52 weeks, or not whole mesocycles, writing nothing', async () => {
      const { start, current } = await seededUser();
      for (const lengthWeeks of [2, 10, 53, 0]) {
        const res = await start({ fromProgram: '5-3-1', program: '5-3-1', macrocycleDate: '2026-12-07', expectedMacrocycleNum: 1, lengthWeeks });
        expect(res.status).toBe(400);
      }
      expect(((await current('5-3-1')).body as MacrocycleDashboardResponse).macrocycleNum).toBe(1);
    });
  });

  it('refuses the reserved non-cycle program and a malformed program id', async () => {
    const { call, start } = await seededUser();

    expect((await start({ fromProgram: '5-3-1', program: 'non-cycle', macrocycleDate: '2026-12-14' })).status).toBe(400);
    expect((await call('GET', '/macrocycles/next?program=rpt&from=no%20spaces')).status).toBe(400);
    expect((await call('GET', '/macrocycles/next?program=rpt')).status).toBe(400);
  });
});
