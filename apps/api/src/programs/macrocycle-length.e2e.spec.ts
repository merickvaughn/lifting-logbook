import 'reflect-metadata';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { buildLiftRecordsPreImage, liftRecordNaturalKey, PRESET_BASE_SPECS, programWorkoutKeys, withMacrocycleLength } from '@lifting-logbook/core';
import { emptyFocusDayState } from '@lifting-logbook/types/values';
import type { ChangeMacrocycleLengthResponse, MacrocycleDashboardResponse } from '@lifting-logbook/types';
import { IRepositoryFactory, RepositoryBundle } from '../ports/factory';
import { REPOSITORY_FACTORY } from '../ports/tokens';
import { createTestApp } from '../testing/create-test-app';
import { InMemoryMacrocycleRepository } from '../adapters/in-memory/macrocycle.adapter';

/** POST /programs/:program/macrocycles/:num/length (#2726), in-memory adapters. */
describe('changing a running macrocycle length (e2e, in-memory adapters)', () => {
  let app: NestFastifyApplication;
  let nextUser = 0;

  beforeAll(async () => {
    app = await createTestApp();
  });

  afterAll(async () => {
    await app.close();
  });

  const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
  const spec = PRESET_BASE_SPECS['5-3-1']!;
  /** How many workouts 5/3/1 runs at `weeks` weeks. */
  const workoutsAt = (weeks: number) => programWorkoutKeys('5-3-1', withMacrocycleLength(spec, weeks)).length;
  const perWeek = workoutsAt(3) / 3;

  /** A fresh user on 5/3/1, Macrocycle 1 started Monday 2026-09-07, with a schedule unless `scheduled` is false. */
  const seededUser = async ({ scheduled = true } = {}) => {
    const user = `macrocycle-length-e2e-${++nextUser}`;
    const repos: RepositoryBundle = await app
      .get<IRepositoryFactory>(REPOSITORY_FACTORY)
      .forUser({ id: user, email: `${user}@example.com`, provider: 'dev' });
    const call = async (method: 'GET' | 'POST', url: string, payload?: unknown) => {
      const res = await app.getHttpAdapter().getInstance().inject({
        method,
        url,
        headers: { authorization: `Bearer ${user}`, ...(payload ? { 'content-type': 'application/json' } : {}) },
        ...(payload ? { payload: JSON.stringify(payload) } : {}),
      });
      return { status: res.statusCode, body: res.body ? res.json() : undefined };
    };
    await repos.userSettings.upsertSettings({
      activeProgram: '5-3-1',
      ...(scheduled && { workoutSchedule: { type: 'fixed' as const, days: [0, 2, 4, 5] } }),
    });
    expect((await call('POST', '/programs/5-3-1/macrocycles/initialize', { macrocycleDate: '2026-09-07' })).status).toBe(201);
    const log = (workoutNum: number, date: string) =>
      repos.liftRecord.appendLiftRecords('5-3-1', [
        { program: '5-3-1', macrocycleNum: 1, workoutNum, date: day(date), lift: 'Squat', setNum: 1, weight: 200, reps: 5, notes: '' },
      ]);
    const change = (body: Record<string, unknown>, num = 1) =>
      call('POST', `/programs/5-3-1/macrocycles/${num}/length`, { today: '2026-09-20', ...body });
    const dashboard = async () => (await call('GET', '/programs/5-3-1/macrocycles/current')).body as MacrocycleDashboardResponse;
    const rows = () => repos.macrocycleScheduledWorkout.getScheduledWorkouts('5-3-1', 1);
    return { repos, call, log, change, dashboard, rows };
  };

  it('lengthens: adds workouts dated by the schedule after the current last one, keeping every date', async () => {
    const { change, dashboard, rows } = await seededUser();
    const before = await rows();
    expect(before).toHaveLength(workoutsAt(12));
    const lastBefore = before[before.length - 1]!.scheduledDate;

    const res = await change({ lengthWeeks: 15 });
    expect(res.status).toBe(200);
    const body = res.body as ChangeMacrocycleLengthResponse;
    expect(body).toMatchObject({ applied: true, lengthWeeks: 15, workouts: workoutsAt(15), loggedPastEnd: [], dropped: 0 });

    const after = await rows();
    expect(after).toHaveLength(workoutsAt(15));
    // Nothing that was scheduled moves.
    expect(after.slice(0, before.length)).toEqual(before);
    const added = after.slice(before.length);
    expect(added[0]!.scheduledDate.getTime()).toBeGreaterThan(lastBefore.getTime());
    // On the lifter's training days (Mon, Wed, Fri, Sat).
    for (const r of added) expect([1, 3, 5, 6]).toContain(r.scheduledDate.getUTCDay());
    expect(body.lastDate).toBe(added[added.length - 1]!.scheduledDate.toISOString().slice(0, 10));
    expect((await dashboard()).lengthWeeks).toBe(15);
  });

  it('a dry run says what the change would do and writes nothing', async () => {
    const { change, dashboard, rows } = await seededUser();
    const before = await rows();
    const res = await change({ lengthWeeks: 15, dryRun: true });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ applied: false, workouts: workoutsAt(15) });
    expect(await rows()).toEqual(before);
    expect((await dashboard()).lengthWeeks).toBeUndefined();
  });

  it('a dry run takes only the shared lock, so another write in progress does not hold it up; a save waits', async () => {
    const { repos, change } = await seededUser();
    // Another request holds the shared lock, as a logged set or a re-date does while it writes.
    (repos.macrocycle as InMemoryMacrocycleRepository).lockHeld = 'shared';
    try {
      expect((await change({ lengthWeeks: 15, dryRun: true })).status).toBe(200);
      expect((await change({ lengthWeeks: 15 })).status).toBe(409);
    } finally {
      (repos.macrocycle as InMemoryMacrocycleRepository).lockHeld = null;
    }
  });

  it('a dry run on a macrocycle with no row (an older revision started it) adds none; saving does', async () => {
    const { repos, change } = await seededUser();
    // The in-memory delete drops the dashboard with the row, so the dashboard is put back.
    const started = await repos.macrocycleDashboard.getMacrocycleDashboard('5-3-1');
    await repos.macrocycle.delete('5-3-1', [1]);
    await repos.macrocycleDashboard.saveMacrocycleDashboard(started);
    expect((await change({ lengthWeeks: 15, dryRun: true })).status).toBe(200);
    expect(await repos.macrocycle.findByNumber('5-3-1', 1)).toBeNull();
    expect((await change({ lengthWeeks: 15 })).status).toBe(200);
    expect((await repos.macrocycle.findByNumber('5-3-1', 1))?.lengthWeeks).toBe(15);
  });

  it('shortens with nothing logged past the end: drops the unlogged workouts past it', async () => {
    const { repos, change, rows } = await seededUser();
    const n = workoutsAt(9);
    await repos.workoutSkipOverride.skipWorkout('5-3-1', 1, n + 1);
    await repos.workoutDateOverride.upsertOverride('5-3-1', 1, n + 2, day('2026-12-30'));
    const res = await change({ lengthWeeks: 9 });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ applied: true, workouts: n, dropped: workoutsAt(12) - n, loggedPastEnd: [] });
    expect((await rows()).map((r) => r.workoutNum)).toEqual(Array.from({ length: n }, (_, i) => i + 1));
    // The dropped workouts' skips and date changes go with them, so lengthening again starts clean.
    expect(await repos.workoutSkipOverride.getSkipsForMacrocycle('5-3-1', 1)).toEqual(new Set());
    expect(await repos.workoutDateOverride.getOverridesForMacrocycle('5-3-1', 1)).toEqual(new Map());
  });

  describe('shortening past logged workouts', () => {
    // Logged in week 8 of the 12, which a 6-week macrocycle doesn't reach.
    const pastNum = () => 7 * perWeek + 1;

    it('asks first: without a choice it is a 400 that writes nothing, and the dry run names the shortest length that holds them', async () => {
      const { change, log, dashboard } = await seededUser();
      await log(pastNum(), '2026-10-26');
      const dry = (await change({ lengthWeeks: 6, dryRun: true })).body as ChangeMacrocycleLengthResponse;
      expect(dry.loggedPastEnd).toEqual([pastNum()]);
      // 5/3/1 runs whole 3-week mesocycles, so week 8 needs 9 weeks.
      expect(dry.shortestHoldingWeeks).toBe(9);
      expect(dry.canMove).toBe(true);

      const res = await change({ lengthWeeks: 6 });
      expect(res.status).toBe(400);
      expect(res.body).toMatchObject({ code: 'logged-past-end' });
      expect((await dashboard()).lengthWeeks).toBeUndefined();
    });

    it('keep: the logged workout stays with its number and date, outside the schedule', async () => {
      const { repos, change, log, rows, dashboard } = await seededUser();
      await log(pastNum(), '2026-10-26');
      const res = await change({ lengthWeeks: 6, loggedPastEnd: 'keep' });
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ applied: true, moved: [] });
      const records = await repos.liftRecord.getLiftRecords('5-3-1', 1);
      expect(records.map((r) => r.workoutNum)).toEqual([pastNum()]);
      // Its scheduled row stays; the other rows past the end go.
      expect((await rows()).map((r) => r.workoutNum)).toEqual([
        ...Array.from({ length: workoutsAt(6) }, (_, i) => i + 1),
        pastNum(),
      ]);
      const board = await dashboard();
      expect(board.lengthWeeks).toBe(6);
      expect(board.completedWorkoutNums).toContain(pastNum());
    });

    it('move: the logged workout moves onto the last unlogged day of the shorter run', async () => {
      const { repos, change, log, rows } = await seededUser();
      const n = workoutsAt(6);
      await log(n, '2026-10-19'); // the last day is logged, so the move takes the one before it
      await log(pastNum(), '2026-10-26');
      await repos.workoutSkipOverride.skipWorkout('5-3-1', 1, n - 1);
      const res = await change({ lengthWeeks: 6, loggedPastEnd: 'move' });
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ applied: true, moved: [{ from: pastNum(), to: n - 1 }] });
      const records = await repos.liftRecord.getLiftRecords('5-3-1', 1);
      expect(records.map((r) => r.workoutNum).sort((a, b) => a - b)).toEqual([n - 1, n]);
      // The sets keep their day.
      expect(records.find((r) => r.workoutNum === n - 1)!.date).toEqual(day('2026-10-26'));
      // The skip on the day it moved onto goes, and nothing is left past the end.
      expect(await repos.workoutSkipOverride.getSkipsForMacrocycle('5-3-1', 1)).toEqual(new Set());
      expect(Math.max(...(await rows()).map((r) => r.workoutNum))).toBe(n);
    });

    it('move: the workout keeps its lift changes, focus choices and import key on its new day', async () => {
      const { repos, change, log } = await seededUser();
      const n = workoutsAt(6);
      const from = pastNum();
      await log(from, '2026-10-26');
      await repos.workoutLiftOverride.upsertOverride('5-3-1', 1, from, { lift: 'Squat', action: 'replace', replacedBy: 'Front Squat' });
      await repos.workoutLiftOverride.upsertOverride('5-3-1', 1, n, { lift: 'Bench Press', action: 'remove' });
      const choices = { ...emptyFocusDayState(), dismissed: true };
      await repos.focus.saveDayState('5-3-1', 1, from, choices);
      await repos.focus.saveDayState('5-3-1', 1, from + 1, choices); // a later unlogged workout, cleared
      const key = (workoutNum: number) =>
        liftRecordNaturalKey({ macrocycleNum: 1, workoutNum, date: day('2026-10-26'), lift: 'Squat', setNum: 1 });
      await repos.importBatch.save({
        id: 'batch-move',
        userId: '',
        program: '5-3-1',
        destination: 'lift-records',
        preImage: buildLiftRecordsPreImage(await repos.liftRecord.getLiftRecords('5-3-1', 1)),
        createdAt: new Date(),
      });

      const res = await change({ lengthWeeks: 6, loggedPastEnd: 'move', expectedLoggedPastEnd: [from] });
      expect(res.body).toMatchObject({ moved: [{ from, to: n }] });
      const overrides = await repos.workoutLiftOverride.getOverridesForMacrocycle('5-3-1', 1);
      expect(overrides.get(n)).toEqual([expect.objectContaining({ lift: 'Squat', action: 'replace', replacedBy: 'Front Squat' })]);
      expect(overrides.get(from) ?? []).toEqual([]);
      const states = await repos.focus.getDayStatesForMacrocycle('5-3-1', 1);
      expect([...states.keys()]).toEqual([n]);
      const batches = await repos.importBatch.listWithKeysOn('5-3-1', 'lift-records', { on: [1] });
      expect(Object.keys(batches.find((b) => b.id === 'batch-move')?.preImage ?? {})).toEqual([key(n)]);
    });

    it('move: a workout logged with no focus choices clears the ones its new day had', async () => {
      const { repos, change, log } = await seededUser();
      const n = workoutsAt(6);
      await log(pastNum(), '2026-10-26');
      await repos.focus.saveDayState('5-3-1', 1, n, { ...emptyFocusDayState(), dismissed: true });
      const res = await change({ lengthWeeks: 6, loggedPastEnd: 'move', expectedLoggedPastEnd: [pastNum()] });
      expect(res.body).toMatchObject({ moved: [{ from: pastNum(), to: n }] });
      expect((await repos.focus.getDayStatesForMacrocycle('5-3-1', 1)).size).toBe(0);
    });

    it('move: an ended workout stays ended on its new day, and a cleared day keeps no mark (#2850)', async () => {
      const { repos, change, log } = await seededUser();
      const n = workoutsAt(6);
      const from = pastNum();
      await log(from, '2026-10-26');
      await repos.workoutEndMark.endWorkout('5-3-1', 1, from);
      await repos.workoutEndMark.endWorkout('5-3-1', 1, from + 1); // an unlogged day past the end, cleared
      await repos.workoutEndMark.endWorkout('5-3-1', 1, 1); // a day the change leaves alone
      const res = await change({ lengthWeeks: 6, loggedPastEnd: 'move', expectedLoggedPastEnd: [from] });
      expect(res.body).toMatchObject({ moved: [{ from, to: n }] });
      expect(await repos.workoutEndMark.getEndedForMacrocycle('5-3-1', 1)).toEqual(new Set([1, n]));
    });

    it('move: a workout that was not ended leaves its new day without a mark (#2850)', async () => {
      const { repos, change, log } = await seededUser();
      const n = workoutsAt(6);
      await log(pastNum(), '2026-10-26');
      await repos.workoutEndMark.endWorkout('5-3-1', 1, n);
      const res = await change({ lengthWeeks: 6, loggedPastEnd: 'move', expectedLoggedPastEnd: [pastNum()] });
      expect(res.body).toMatchObject({ moved: [{ from: pastNum(), to: n }] });
      expect(await repos.workoutEndMark.getEndedForMacrocycle('5-3-1', 1)).toEqual(new Set());
    });

    it('a workout logged past the end since the check is a 409 that writes nothing', async () => {
      const { repos, change, log } = await seededUser();
      await log(pastNum(), '2026-10-26');
      await log(pastNum() + 1, '2026-10-27');
      const res = await change({ lengthWeeks: 6, loggedPastEnd: 'move', expectedLoggedPastEnd: [pastNum()] });
      expect(res.status).toBe(409);
      expect(res.body).toMatchObject({ code: 'length-plan-changed' });
      expect((await repos.macrocycle.findByNumber('5-3-1', 1))?.lengthWeeks).toBeNull();
    });

    it('move is refused when the shorter run has too few unlogged days', async () => {
      const { change, log } = await seededUser();
      const n = workoutsAt(3);
      for (let w = 1; w <= n; w++) await log(w, '2026-09-07');
      await log(pastNum(), '2026-10-26');
      const dry = (await change({ lengthWeeks: 3, dryRun: true })).body as ChangeMacrocycleLengthResponse;
      expect(dry.canMove).toBe(false);
      const res = await change({ lengthWeeks: 3, loggedPastEnd: 'move' });
      expect(res.status).toBe(400);
      expect(res.body).toMatchObject({ code: 'logged-past-end-no-room' });
    });
  });

  it('redistribute: re-dates every unlogged workout from today across the new length', async () => {
    const { change, log, rows } = await seededUser();
    await log(1, '2026-09-07');
    const res = await change({ lengthWeeks: 15, schedule: 'redistribute', today: '2026-10-01' });
    expect(res.status).toBe(200);
    const after = await rows();
    expect(after).toHaveLength(workoutsAt(15));
    // The logged workout keeps its row; every other one is on or after today.
    expect(after[0]!.scheduledDate).toEqual(day('2026-09-07'));
    for (const r of after.slice(1)) expect(r.scheduledDate.getTime()).toBeGreaterThanOrEqual(day('2026-10-01').getTime());
  });

  it('an unscheduled macrocycle stays unscheduled when it lengthens', async () => {
    const { change, rows } = await seededUser({ scheduled: false });
    expect(await rows()).toEqual([]);
    const res = await change({ lengthWeeks: 15 });
    expect(res.status).toBe(200);
    expect(await rows()).toEqual([]);
    // The last workout takes its spec date: week 15 of a macrocycle that started 2026-09-07.
    expect((res.body as ChangeMacrocycleLengthResponse).lastDate! >= '2026-12-14').toBe(true);
  });

  it('changing back to the program length stores none', async () => {
    const { change, dashboard } = await seededUser();
    await change({ lengthWeeks: 15 });
    expect((await change({ lengthWeeks: 12 })).status).toBe(200);
    expect((await dashboard()).lengthWeeks).toBeUndefined();
  });

  it('refuses a length the program cannot run, and a macrocycle that is not the current one', async () => {
    const { change } = await seededUser();
    expect((await change({ lengthWeeks: 7 })).status).toBe(400);
    expect((await change({ lengthWeeks: 54 })).status).toBe(400);
    const stale = await change({ lengthWeeks: 15 }, 2);
    expect(stale.status).toBe(409);
    expect(stale.body).toMatchObject({ code: 'macrocycle-not-current' });
  });
});
