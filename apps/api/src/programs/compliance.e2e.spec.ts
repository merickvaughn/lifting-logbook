import 'reflect-metadata';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { LiftRecord, parseIsoDate } from '@lifting-logbook/core';
import type { ComplianceResponse } from '@lifting-logbook/types';
import { complianceResponseSchema, findResponseMismatch } from '@lifting-logbook/types/response-schemas';
import { IRepositoryFactory, RepositoryBundle } from '../ports/factory';
import { REPOSITORY_FACTORY } from '../ports/tokens';
import { createTestApp } from '../testing/create-test-app';

// GET /compliance (#3339) over two custom programs whose one-week specs date every workout a
// fixed number of days after the macrocycle's start (no schedule), so each case below names its
// workout's day. The lifter's today is 2026-12-31, and the window, 91 days with today, starts 2026-10-02.
describe('Compliance (e2e, in-memory adapters)', () => {
  const TODAY = '2026-12-31';
  let app: NestFastifyApplication;
  let lifter = 0;

  beforeAll(async () => {
    app = await createTestApp();
  });

  afterAll(async () => {
    await app.close();
  });

  const newLifter = async () => {
    const id = `compliance-e2e-${++lifter}`;
    const repos: RepositoryBundle = await app
      .get<IRepositoryFactory>(REPOSITORY_FACTORY)
      .forUser({ id, email: `${id}@example.com`, provider: 'dev' });
    const request = (method: 'GET' | 'POST' | 'PATCH', url: string, body?: unknown) =>
      app.getHttpAdapter().getInstance().inject({
        method,
        url,
        headers: { authorization: `Bearer ${id}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
        ...(body === undefined ? {} : { payload: JSON.stringify(body) }),
      });
    /** A custom program with a workout on each offset of its one week. */
    const program = async (name: string, offsets: number[]): Promise<string> => {
      const specs = offsets.map((offset) => ({
        week: 1,
        offset,
        lift: 'Bench Press',
        increment: 5,
        order: 1,
        sets: 3,
        reps: 5,
        amrap: false,
        warmUpPct: '0.4,0.5,0.6',
        wtDecrementPct: 0.1,
        activation: 'Band Pull-Apart',
      }));
      const res = await request('POST', '/programs/custom', { name, specs });
      if (res.statusCode !== 201) throw new Error(`POST /programs/custom: ${res.statusCode} ${res.body}`);
      return res.json<{ id: string }>().id;
    };
    const log = (programId: string, macrocycleNum: number, workoutNum: number, date: string): Promise<number> =>
      repos.liftRecord.appendLiftRecords(programId, [
        { program: programId, macrocycleNum, workoutNum, date: parseIsoDate(date), lift: 'Bench Press', setNum: 1, weight: 100, reps: 5, notes: '' } satisfies LiftRecord,
      ]);
    const compliance = async (today = TODAY) => {
      const res = await request('GET', `/compliance?today=${today}`);
      expect(res.statusCode).toBe(200);
      // The schema api-client checks the response against (#3466), held to the real server's.
      expect(findResponseMismatch(complianceResponseSchema, res.json())).toBeUndefined();
      return res.json<ComplianceResponse>();
    };
    return { repos, request, program, log, compliance };
  };

  // spec: rule-331, rule-332, rule-333, requirement-353
  it('counts the due workouts of every program in the window, legitimate misses apart, and reasons over all history', async () => {
    const { repos, request, program, log, compliance } = await newLifter();
    const past = await program('Past program', [0, 2, 4]);
    const current = await program('Current program', [0, 2, 4, 6]);

    // Past program, macrocycle 1: ended 2026-11-04. Workout 1 (11-02) done, workout 2 (11-04)
    // skipped for an injury, workout 3 (11-06) after the end, so not due.
    await repos.macrocycle.create({
      program: past, macrocycleNum: 1, startDate: parseIsoDate('2026-11-02'), endDate: parseIsoDate('2026-11-04'), status: 'completed', origin: 'live',
    });
    await log(past, 1, 1, '2026-11-02');
    await repos.workoutSkipOverride.skipWorkout(past, 1, 2, 'Tweaked a knee', 'injury');
    // Past program, macrocycle 2: ended before the window, so only its skip counts, toward recurrence.
    await repos.macrocycle.create({
      program: past, macrocycleNum: 2, startDate: parseIsoDate('2026-08-03'), endDate: parseIsoDate('2026-08-07'), status: 'completed', origin: 'live',
    });
    await repos.workoutSkipOverride.skipWorkout(past, 2, 1, undefined, 'injury');

    // The active program's current macrocycle, from 2026-12-26: workout 1 (12-26) skipped for
    // travel, workout 2 (12-28) missed with no skip, workout 3 (12-30) done, workout 4 (2027-01-01)
    // upcoming.
    expect((await request('POST', `/programs/${current}/macrocycles/initialize`, { macrocycleDate: '2026-12-26' })).statusCode).toBe(201);
    expect((await request('PATCH', '/users/me/settings', { activeProgram: current })).statusCode).toBe(200);
    await repos.workoutSkipOverride.skipWorkout(current, 1, 1, undefined, 'travel');
    await log(current, 1, 3, '2026-12-30');

    expect(await compliance()).toEqual({
      windowStart: '2026-10-02',
      windowEnd: TODAY,
      due: 5,
      done: 2,
      missed: 3,
      legitimateMisses: 1,
      percent: 40,
      goal: 90,
      reasons: [
        { reason: 'injury', count: 2, macrocycles: 2, recurring: true },
        { reason: 'travel', count: 1, macrocycles: 1, recurring: false },
      ],
      // Newest first, each with its program, and only the current macrocycle's marked current.
      missedWorkouts: [
        { date: '2026-12-28', program: current, macrocycleNum: 1, workoutNum: 2, skipReason: null, skipped: false, current: true },
        { date: '2026-12-26', program: current, macrocycleNum: 1, workoutNum: 1, skipReason: 'travel', skipped: true, current: true },
        { date: '2026-11-04', program: past, macrocycleNum: 1, workoutNum: 2, skipReason: 'injury', skipped: true, current: false },
      ],
    });
  });

  // spec: rule-331
  it("stops counting a macrocycle left unended at its last session, but not the active program's", async () => {
    const { repos, request, program, log, compliance } = await newLifter();
    const left = await program('Left program', [0, 2, 4]);
    const active = await program('Active program', [0, 2, 4]);
    // Left unended after its first workout (12-07), with no session since: only that workout counts.
    await repos.macrocycle.create({ program: left, macrocycleNum: 1, startDate: parseIsoDate('2026-12-07'), status: 'in-progress', origin: 'live' });
    await log(left, 1, 1, '2026-12-07');
    // The active program's current macrocycle has had no session either, and all three of its
    // workouts (12-01, 12-03, 12-05) still count as missed.
    expect((await request('POST', `/programs/${active}/macrocycles/initialize`, { macrocycleDate: '2026-12-01' })).statusCode).toBe(201);
    expect((await request('PATCH', '/users/me/settings', { activeProgram: active })).statusCode).toBe(200);

    expect(await compliance()).toMatchObject({ due: 4, done: 1, missed: 3, percent: 25 });
  });

  // spec: rule-331
  it('ends a macrocycle at its last session from the day the lifter moves on, or gives it a final status', async () => {
    const { repos, request, program, log, compliance } = await newLifter();
    const left = await program('Left program', [0, 2, 4]);
    const finished = await program('Finished program', [0, 2, 4]);
    const active = await program('Active program', [0, 2, 4]);
    // Left 10 days ago, too recently to read as abandoned: only its first workout (12-21) counts,
    // not 12-23 and 12-25, which the active program's days took over.
    await repos.macrocycle.create({ program: left, macrocycleNum: 1, startDate: parseIsoDate('2026-12-21'), status: 'in-progress', origin: 'live' });
    await log(left, 1, 1, '2026-12-21');
    // Marked completed with no end date: only its first workout (12-14) counts.
    await repos.macrocycle.create({
      program: finished, macrocycleNum: 1, startDate: parseIsoDate('2026-12-14'), status: 'completed', statusChosen: true, origin: 'live',
    });
    await log(finished, 1, 1, '2026-12-14');
    // A program with no spec any more has nothing to count.
    await repos.macrocycle.create({ program: 'deleted-custom-program', macrocycleNum: 1, startDate: parseIsoDate('2026-12-14'), status: 'in-progress', origin: 'live' });
    // The active program, from 12-28: 12-28 missed, 12-30 done, 2027-01-01 upcoming.
    expect((await request('POST', `/programs/${active}/macrocycles/initialize`, { macrocycleDate: '2026-12-28' })).statusCode).toBe(201);
    expect((await request('PATCH', '/users/me/settings', { activeProgram: active })).statusCode).toBe(200);
    await log(active, 1, 2, '2026-12-30');

    expect(await compliance()).toMatchObject({ due: 4, done: 3, missed: 1, percent: 75 });
  });

  // spec: requirement-353
  it("marks only the active program's current macrocycle's missed workouts current, not an earlier one's", async () => {
    const { repos, request, program, compliance } = await newLifter();
    const active = await program('Active program', [0, 2]);
    // Its first macrocycle ended in the window with workout 2 (11-04) missed; a workout page
    // shows only the current macrocycle, so that one mustn't link (#3492).
    await repos.macrocycle.create({
      program: active, macrocycleNum: 1, startDate: parseIsoDate('2026-11-02'), endDate: parseIsoDate('2026-11-04'), status: 'completed', origin: 'live',
    });
    expect((await request('POST', `/programs/${active}/macrocycles/initialize`, { macrocycleDate: '2026-12-28' })).statusCode).toBe(201);
    expect((await request('PATCH', '/users/me/settings', { activeProgram: active })).statusCode).toBe(200);

    const { missedWorkouts } = await compliance();
    expect(missedWorkouts?.map(({ macrocycleNum, workoutNum, current }) => ({ macrocycleNum, workoutNum, current }))).toEqual([
      { macrocycleNum: 2, workoutNum: 2, current: true },
      { macrocycleNum: 2, workoutNum: 1, current: true },
      { macrocycleNum: 1, workoutNum: 2, current: false },
      { macrocycleNum: 1, workoutNum: 1, current: false },
    ]);
  });

  // spec: requirement-321
  it("returns the lifter's goal", async () => {
    const { request, compliance } = await newLifter();
    expect((await request('PATCH', '/users/me/settings', { complianceGoal: 75 })).statusCode).toBe(200);
    expect((await compliance()).goal).toBe(75);
  });

  it('gives no figure with nothing due', async () => {
    const { compliance } = await newLifter();
    expect(await compliance()).toMatchObject({ due: 0, done: 0, missed: 0, percent: null, goal: 90, reasons: [] });
  });

  it("refuses a request without the lifter's today", async () => {
    const { request } = await newLifter();
    expect((await request('GET', '/compliance')).statusCode).toBe(400);
    expect((await request('GET', '/compliance?today=2026-13-01')).statusCode).toBe(400);
  });
});
