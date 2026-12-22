import 'reflect-metadata';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import type { NonCycleWorkoutResponse } from '@lifting-logbook/types';
import { MACROCYCLE_ID_HEADER, NON_CYCLE_PROGRAM } from '@lifting-logbook/types/values';
import { IRepositoryFactory, RepositoryBundle } from '../ports/factory';
import { REPOSITORY_FACTORY } from '../ports/tokens';
import { createTestApp } from '../testing/create-test-app';

/** Moving a logged non-cycle workout into the current macrocycle (#2790), in-memory adapters. */
// spec: rule-316
describe('Attach a non-cycle workout to the current macrocycle (e2e, in-memory adapters)', () => {
  const PROGRAM = '5-3-1';
  let app: NestFastifyApplication;
  let nextUser = 0;

  beforeAll(async () => {
    app = await createTestApp();
  });

  afterAll(async () => {
    await app.close();
  });

  const NOW = new Date();
  const isoDay = (offsetDays: number) =>
    new Date(Date.UTC(NOW.getUTCFullYear(), NOW.getUTCMonth(), NOW.getUTCDate() + offsetDays)).toISOString().slice(0, 10);

  /** A fresh user with a macrocycle of {@link PROGRAM} started ten days ago. */
  const setUp = async () => {
    const user = `attach-non-cycle-e2e-${++nextUser}`;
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
    const repos = (): Promise<RepositoryBundle> =>
      app.get<IRepositoryFactory>(REPOSITORY_FACTORY).forUser({ id: user, email: `${user}@example.com`, provider: 'dev' });
    expect(
      (await inject('POST', `/programs/${PROGRAM}/macrocycles/initialize`, { macrocycleDate: isoDay(-10) })).statusCode,
    ).toBe(201);
    const macrocycleId = ((await inject('GET', `/programs/${PROGRAM}/workouts/1`)).json() as { macrocycleId: string })
      .macrocycleId;
    /** A non-cycle workout of two squat sets and a held curl set, three days ago. */
    const nonCycle = async (date = isoDay(-3)) => {
      const res = await inject('POST', '/non-cycle-workouts', { date, lift: 'Squat', setNum: 1, weight: 225, reps: 5 });
      expect(res.statusCode).toBe(201);
      const workout = res.json() as NonCycleWorkoutResponse;
      for (const set of [
        { lift: 'Squat', setNum: 2, weight: 235, reps: 3, notes: 'felt fast' },
        { lift: 'Barbell Curl', setNum: 1, weight: 65, reps: 10, holdsMax: true },
      ]) {
        const added = await inject(
          'POST',
          `/programs/${NON_CYCLE_PROGRAM}/lift-records`,
          { macrocycleNum: 1, workoutNum: workout.workoutNum, date, ...set },
          workout.macrocycleId,
        );
        expect(added.statusCode).toBe(201);
      }
      return workout;
    };
    const attach = (workoutNum: number, nonCycleWorkoutNum: number, id: string | undefined = macrocycleId) =>
      inject('POST', `/programs/${PROGRAM}/macrocycles/1/workouts/${workoutNum}/attach`, { nonCycleWorkoutNum }, id);
    return { inject, repos, macrocycleId, nonCycle, attach };
  };

  it('moves every set into the workout, as it was logged, and the non-cycle workout is gone', async () => {
    const { inject, repos, nonCycle, attach } = await setUp();
    const workout = await nonCycle();

    expect((await attach(2, workout.workoutNum)).statusCode).toBe(204);

    const moved = await (await repos()).liftRecord.getLiftRecords(PROGRAM, 1, 2);
    expect(moved.map(({ lift, setNum, weight, reps, notes, holdsMax, date }) => ({
      lift, setNum, weight, reps, notes, holdsMax: holdsMax ?? false, date: date.toISOString().slice(0, 10),
    }))).toEqual(
      expect.arrayContaining([
        { lift: 'Squat', setNum: 1, weight: 225, reps: 5, notes: '', holdsMax: false, date: isoDay(-3) },
        { lift: 'Squat', setNum: 2, weight: 235, reps: 3, notes: 'felt fast', holdsMax: false, date: isoDay(-3) },
        { lift: 'Barbell Curl', setNum: 1, weight: 65, reps: 10, notes: '', holdsMax: true, date: isoDay(-3) },
      ]),
    );
    expect(moved).toHaveLength(3);
    expect((await inject('GET', `/non-cycle-workouts/${workout.workoutNum}`)).statusCode).toBe(404);
    // The workout page lists the moved sets.
    const page = (await inject('GET', `/programs/${PROGRAM}/workouts/2`)).json() as { lifts: { lift: string; sets: unknown[] }[] };
    expect(page.lifts.find((l) => l.lift === 'Barbell Curl')?.sets).toHaveLength(1);
  });

  it('refuses a workout that already has sets, and moves nothing', async () => {
    const { repos, nonCycle, attach } = await setUp();
    const first = await nonCycle();
    const second = await nonCycle(isoDay(-2));
    expect((await attach(1, first.workoutNum)).statusCode).toBe(204);

    const res = await attach(1, second.workoutNum);
    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ code: 'workout-has-sets' });
    expect(await (await repos()).liftRecord.getLiftRecords(NON_CYCLE_PROGRAM, 1, second.workoutNum)).toHaveLength(3);
    expect(await (await repos()).liftRecord.getLiftRecords(PROGRAM, 1, 1)).toHaveLength(3);
  });

  it('refuses a workout dated before the macrocycle starts', async () => {
    const { repos, nonCycle, attach } = await setUp();
    const early = await nonCycle(isoDay(-12));
    const res = await attach(1, early.workoutNum);
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ code: 'workout-before-macrocycle' });
    expect(await (await repos()).liftRecord.getLiftRecords(PROGRAM, 1, 1)).toHaveLength(0);
  });

  it('gives a 404 for a non-cycle workout that doesn’t exist, and a 400 for a workout outside the macrocycle', async () => {
    const { nonCycle, attach } = await setUp();
    expect((await attach(1, 99)).statusCode).toBe(404);
    const workout = await nonCycle();
    // 5/3/1 runs 12 weeks of two days: 24 workouts.
    expect((await attach(25, workout.workoutNum)).statusCode).toBe(400);
    expect((await attach(0, workout.workoutNum)).statusCode).toBe(400);
  });

  it('asks for the page’s macrocycle id, as every page write does', async () => {
    const { nonCycle, attach } = await setUp();
    const workout = await nonCycle();
    const res = await attach(1, workout.workoutNum, '');
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ code: 'macrocycle-id-required' });
  });

  it('refuses a macrocycle that is no longer the current one', async () => {
    const { inject, macrocycleId, nonCycle, attach } = await setUp();
    expect((await inject('POST', `/programs/${PROGRAM}/macrocycles`, {}, macrocycleId)).statusCode).toBe(201);
    const workout = await nonCycle(isoDay(-1));
    const res = await attach(1, workout.workoutNum);
    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ code: 'macrocycle-not-current' });
  });

  // spec: rule-317
  it('clears a skip saved for the workout, since the lifter did it', async () => {
    const { inject, repos, macrocycleId, nonCycle, attach } = await setUp();
    expect((await inject('POST', `/programs/${PROGRAM}/macrocycles/1/workouts/3/skip`, {}, macrocycleId)).statusCode).toBe(204);
    const workout = await nonCycle();
    expect((await attach(3, workout.workoutNum)).statusCode).toBe(204);
    expect((await (await repos()).workoutSkipOverride.getSkipsForMacrocycle(PROGRAM, 1)).has(3)).toBe(false);
  });
});
