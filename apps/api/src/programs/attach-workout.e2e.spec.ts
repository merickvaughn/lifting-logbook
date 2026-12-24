import 'reflect-metadata';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import type { AttachableWorkoutResponse, NonCycleWorkoutResponse } from '@lifting-logbook/types';
import { MACROCYCLE_ID_HEADER, NON_CYCLE_PROGRAM } from '@lifting-logbook/types/values';
import { InMemoryLiftRecordRepository } from '../adapters/in-memory/lift-record.adapter';
import { IRepositoryFactory, RepositoryBundle } from '../ports/factory';
import { REPOSITORY_FACTORY } from '../ports/tokens';
import { createTestApp } from '../testing/create-test-app';

/** A logged workout to move: its macrocycle's id and its workout number. */
interface Source {
  macrocycleId: string;
  workoutNum: number;
}

/** Moving a logged workout into the current macrocycle (#2790), in-memory adapters. */
// spec: rule-319
describe('Attach a logged workout to the current macrocycle (e2e, in-memory adapters)', () => {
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
    const user = `attach-workout-e2e-${++nextUser}`;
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
    const idOf = async (macrocycleNum: number) => {
      const row = await (await repos()).macrocycle.findByNumber(PROGRAM, macrocycleNum);
      if (!row) throw new Error(`No macrocycle ${macrocycleNum}`);
      return row.id;
    };
    const macrocycleId = await idOf(1);
    /** A non-cycle workout of two squat sets and a held curl set, three days ago. */
    const nonCycle = async (date = isoDay(-3)): Promise<NonCycleWorkoutResponse> => {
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
    const attach = (workoutNum: number, source: Source, id: string | undefined = macrocycleId, macrocycleNum = 1) =>
      inject(
        'POST',
        `/programs/${PROGRAM}/macrocycles/${macrocycleNum}/workouts/${workoutNum}/attach`,
        { sourceMacrocycleId: source.macrocycleId, sourceWorkoutNum: source.workoutNum },
        id,
      );
    const attachable = async (macrocycleNum = 1) => {
      const res = await inject('GET', `/programs/${PROGRAM}/macrocycles/${macrocycleNum}/attachable-workouts`);
      expect(res.statusCode).toBe(200);
      return res.json() as AttachableWorkoutResponse[];
    };
    return { inject, repos, macrocycleId, idOf, nonCycle, attach, attachable };
  };

  it('moves every set into the workout, as it was logged, and the non-cycle workout is gone', async () => {
    const { inject, repos, nonCycle, attach } = await setUp();
    const workout = await nonCycle();

    expect((await attach(2, workout)).statusCode).toBe(204);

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

  it('moves a workout out of an earlier macrocycle, which loses it', async () => {
    const { inject, repos, macrocycleId, idOf, nonCycle, attach, attachable } = await setUp();
    // Macrocycle 1 gets a workout eight days ago; macrocycle 2 then starts nine days ago.
    expect((await attach(1, await nonCycle(isoDay(-8)))).statusCode).toBe(204);
    expect(
      (await inject('POST', `/programs/${PROGRAM}/macrocycles`, { macrocycleDate: isoDay(-9) }, macrocycleId)).statusCode,
    ).toBe(201);
    const earlier = await idOf(1);

    expect(await attachable(2)).toEqual([
      { macrocycleId: earlier, program: PROGRAM, macrocycleNum: 1, workoutNum: 1, date: isoDay(-8), sets: 3 },
    ]);
    expect((await attach(1, { macrocycleId: earlier, workoutNum: 1 }, await idOf(2), 2)).statusCode).toBe(204);

    expect(await (await repos()).liftRecord.getLiftRecords(PROGRAM, 1, 1)).toHaveLength(0);
    expect(await (await repos()).liftRecord.getLiftRecords(PROGRAM, 2, 1)).toHaveLength(3);
  });

  it('lists the workouts that could move in, newest first, each with the macrocycle it belongs to now', async () => {
    const { nonCycle, attach, attachable } = await setUp();
    // Dated before the start, so it isn't offered.
    await nonCycle(isoDay(-12));
    const older = await nonCycle(isoDay(-5));
    const newer = await nonCycle(isoDay(-2));
    // Moved into this macrocycle, so it isn't offered either.
    expect((await attach(1, await nonCycle(isoDay(-4)))).statusCode).toBe(204);

    expect(await attachable()).toEqual([
      { macrocycleId: newer.macrocycleId, program: NON_CYCLE_PROGRAM, macrocycleNum: 1, workoutNum: newer.workoutNum, date: isoDay(-2), sets: 3 },
      { macrocycleId: older.macrocycleId, program: NON_CYCLE_PROGRAM, macrocycleNum: 1, workoutNum: older.workoutNum, date: isoDay(-5), sets: 3 },
    ]);
  });

  it('refuses a workout of this same macrocycle', async () => {
    const { macrocycleId, nonCycle, attach } = await setUp();
    expect((await attach(1, await nonCycle())).statusCode).toBe(204);
    expect((await attach(2, { macrocycleId, workoutNum: 1 })).statusCode).toBe(400);
  });

  it('refuses a workout of an imported macrocycle, which is read-only', async () => {
    const { repos, nonCycle, attach } = await setUp();
    const workout = await nonCycle();
    const bundle = await repos();
    const [set] = await bundle.liftRecord.getLiftRecords(NON_CYCLE_PROGRAM, 1, workout.workoutNum);
    if (!set) throw new Error('The non-cycle workout has no sets');
    const imported = await bundle.macrocycle.create({
      program: 'gzclp',
      macrocycleNum: 1,
      startDate: new Date(`${isoDay(-6)}T00:00:00Z`),
      status: 'completed',
      origin: 'imported',
    });
    await bundle.liftRecord.appendLiftRecords('gzclp', [{ ...set, program: 'gzclp', macrocycleNum: 1, workoutNum: 1 }]);

    const res = await attach(1, { macrocycleId: imported.id, workoutNum: 1 });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ code: 'macrocycle-read-only' });
    expect(await (await repos()).liftRecord.getLiftRecords('gzclp', 1, 1)).toHaveLength(1);
  });

  it('refuses a workout that already has sets, and moves nothing', async () => {
    const { repos, nonCycle, attach } = await setUp();
    const first = await nonCycle();
    const second = await nonCycle(isoDay(-2));
    expect((await attach(1, first)).statusCode).toBe(204);

    const res = await attach(1, second);
    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ code: 'workout-has-sets' });
    expect(await (await repos()).liftRecord.getLiftRecords(NON_CYCLE_PROGRAM, 1, second.workoutNum)).toHaveLength(3);
    expect(await (await repos()).liftRecord.getLiftRecords(PROGRAM, 1, 1)).toHaveLength(3);
  });

  // The in-memory adapter has no transaction, so the rollback that keeps the sets is checked
  // against Postgres in attach-workout.db.e2e.spec.ts; this checks the refusal and its code.
  it('refuses the move with its own code when not every set lands', async () => {
    const { nonCycle, attach } = await setUp();
    const workout = await nonCycle();
    // A set whose key is already taken is skipped by the append: say one of the three was.
    const append = jest.spyOn(InMemoryLiftRecordRepository.prototype, 'appendLiftRecords').mockResolvedValueOnce(2);
    try {
      const res = await attach(1, workout);
      expect(res.statusCode).toBe(409);
      expect(res.json()).toMatchObject({ code: 'workout-move-incomplete' });
    } finally {
      append.mockRestore();
    }
  });

  it('refuses a workout dated before the macrocycle starts', async () => {
    const { repos, nonCycle, attach } = await setUp();
    const early = await nonCycle(isoDay(-12));
    const res = await attach(1, early);
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ code: 'workout-before-macrocycle' });
    expect(await (await repos()).liftRecord.getLiftRecords(PROGRAM, 1, 1)).toHaveLength(0);
  });

  it('gives a 404 for a workout or macrocycle that doesn’t exist, and a 400 for a workout outside the macrocycle', async () => {
    const { nonCycle, attach } = await setUp();
    const workout = await nonCycle();
    expect((await attach(1, { macrocycleId: workout.macrocycleId, workoutNum: 99 })).statusCode).toBe(404);
    expect((await attach(1, { macrocycleId: 'no-such-macrocycle', workoutNum: 1 })).statusCode).toBe(404);
    // 5/3/1 runs 12 weeks of two days: 24 workouts.
    expect((await attach(25, workout)).statusCode).toBe(400);
    expect((await attach(0, workout)).statusCode).toBe(400);
  });

  it('asks for the page’s macrocycle id, as every page write does', async () => {
    const { nonCycle, attach } = await setUp();
    const workout = await nonCycle();
    const res = await attach(1, workout, '');
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ code: 'macrocycle-id-required' });
  });

  it('refuses a macrocycle that is no longer the current one', async () => {
    const { inject, macrocycleId, nonCycle, attach } = await setUp();
    expect((await inject('POST', `/programs/${PROGRAM}/macrocycles`, {}, macrocycleId)).statusCode).toBe(201);
    const workout = await nonCycle(isoDay(-1));
    const res = await attach(1, workout);
    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ code: 'macrocycle-not-current' });
  });

  // spec: rule-317
  it('clears a skip saved for the workout, since the lifter did it', async () => {
    const { inject, repos, macrocycleId, nonCycle, attach } = await setUp();
    expect((await inject('POST', `/programs/${PROGRAM}/macrocycles/1/workouts/3/skip`, {}, macrocycleId)).statusCode).toBe(204);
    const workout = await nonCycle();
    expect((await attach(3, workout)).statusCode).toBe(204);
    expect((await (await repos()).workoutSkipOverride.getSkipsForMacrocycle(PROGRAM, 1)).has(3)).toBe(false);
  });
});
