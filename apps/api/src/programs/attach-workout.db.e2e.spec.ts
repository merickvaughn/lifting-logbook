// Real-Postgres E2E suite for moving a logged workout into the current macrocycle (#2790).
//
// Postgres comes from jest.global-setup.js, which exposes LIFTING_TC_DATABASE_URL (the
// restricted lifting_app role) and LIFTING_TC_OWNER_DATABASE_URL (the owner). Cleanup and the
// read-backs use the owner; every request runs as lifting_app, so the move goes through row-level
// security and the request's transaction as it does in production.
import 'reflect-metadata';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { PrismaClient } from '@prisma/client';
import type { NonCycleWorkoutResponse } from '@lifting-logbook/types';
import { MACROCYCLE_ID_HEADER, NON_CYCLE_PROGRAM } from '@lifting-logbook/types/values';
import { PrismaLiftRecordRepository } from '../adapters/prisma/lift-record.repository';
import { createTestApp } from '../testing/create-test-app';

const APP_ROLE_URL = process.env.LIFTING_TC_DATABASE_URL;
const OWNER_TC_URL = process.env.LIFTING_TC_OWNER_DATABASE_URL;
const describeOrSkip = APP_ROLE_URL && OWNER_TC_URL ? describe : describe.skip;
const OWNER_URL = OWNER_TC_URL ?? '';
const APP_DB_URL = APP_ROLE_URL ?? '';

// See #567: full-suite Windows runs can push a seeding hook past Jest's 5s default.
const DB_E2E_HOOK_TIMEOUT_MS = 30_000;

const PROGRAM = '5-3-1';
const USER_ALICE = 'attach-workout-db-alice';
const USER_BOB = 'attach-workout-db-bob';
const USER_CAROL = 'attach-workout-db-carol';
const USERS = [USER_ALICE, USER_BOB, USER_CAROL];

async function cleanup(owner: PrismaClient): Promise<void> {
  const where = { userId: { in: USERS } };
  await owner.macrocycle.deleteMany({ where });
  await owner.liftRecord.deleteMany({ where });
  await owner.macrocycleDashboard.deleteMany({ where });
  await owner.macrocycleScheduledWorkout.deleteMany({ where });
  await owner.workoutSkipOverride.deleteMany({ where });
  await owner.importBatch.deleteMany({ where });
  await owner.userSettings.deleteMany({ where });
}

const isoDay = (offsetDays: number) => {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + offsetDays)).toISOString().slice(0, 10);
};

describeOrSkip('POST workouts/:workoutNum/attach (full app, lifting_app role)', () => {
  let app: NestFastifyApplication;
  let owner: PrismaClient;

  const injectAs = (user: string, method: string, url: string, body?: unknown, macrocycleId?: string) =>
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

  /** Starts the user's macrocycle ten days ago and logs a two-set non-cycle workout three days ago. */
  const setUp = async (user: string) => {
    expect((await injectAs(user, 'POST', `/programs/${PROGRAM}/macrocycles/initialize`, { macrocycleDate: isoDay(-10) })).statusCode).toBe(201);
    const macrocycleId = ((await injectAs(user, 'GET', `/programs/${PROGRAM}/workouts/1`)).json() as { macrocycleId: string }).macrocycleId;
    const started = await injectAs(user, 'POST', '/non-cycle-workouts', { date: isoDay(-3), lift: 'Squat', setNum: 1, weight: 225, reps: 5 });
    expect(started.statusCode).toBe(201);
    const workout = started.json() as NonCycleWorkoutResponse;
    const second = await injectAs(
      user,
      'POST',
      `/programs/${NON_CYCLE_PROGRAM}/lift-records`,
      { macrocycleNum: 1, workoutNum: workout.workoutNum, date: isoDay(-3), lift: 'Squat', setNum: 2, weight: 235, reps: 3, holdsMax: true },
      workout.macrocycleId,
    );
    expect(second.statusCode).toBe(201);
    return { macrocycleId, workout };
  };

  beforeAll(async () => {
    owner = new PrismaClient({ datasources: { db: { url: OWNER_URL } } });
    await cleanup(owner);
    process.env.DATABASE_URL = APP_DB_URL;
    app = await createTestApp();
  }, DB_E2E_HOOK_TIMEOUT_MS);

  afterAll(async () => {
    await cleanup(owner).catch(() => undefined);
    await app?.close().catch(() => undefined);
    await owner?.$disconnect().catch(() => undefined);
  }, DB_E2E_HOOK_TIMEOUT_MS);

  it('moves the sets in Postgres: under the program workout, none left under non-cycle', async () => {
    const { macrocycleId, workout } = await setUp(USER_ALICE);
    const res = await injectAs(
      USER_ALICE,
      'POST',
      `/programs/${PROGRAM}/macrocycles/1/workouts/2/attach`,
      { sourceMacrocycleId: workout.macrocycleId, sourceWorkoutNum: workout.workoutNum },
      macrocycleId,
    );
    expect(res.statusCode).toBe(204);

    const rows = await owner.liftRecord.findMany({ where: { userId: USER_ALICE }, orderBy: { setNum: 'asc' } });
    expect(rows.map(({ program, macrocycleNum, workoutNum, setNum, weight, reps, holdsMax, date }) => ({
      program, macrocycleNum, workoutNum, setNum, weight, reps, holdsMax, date: date.toISOString().slice(0, 10),
    }))).toEqual([
      { program: PROGRAM, macrocycleNum: 1, workoutNum: 2, setNum: 1, weight: 225, reps: 5, holdsMax: false, date: isoDay(-3) },
      { program: PROGRAM, macrocycleNum: 1, workoutNum: 2, setNum: 2, weight: 235, reps: 3, holdsMax: true, date: isoDay(-3) },
    ]);
  });

  it('can’t move another user’s workout: it is a 404 and their sets stay where they were', async () => {
    const { workout } = await setUp(USER_BOB);
    // Alice's macrocycle and id, Bob's non-cycle macrocycle id and workout: row-level security
    // hides them, so Alice is never offered the workout and can't name it.
    const aliceId = ((await injectAs(USER_ALICE, 'GET', `/programs/${PROGRAM}/workouts/1`)).json() as { macrocycleId: string }).macrocycleId;
    const offered = await injectAs(USER_ALICE, 'GET', `/programs/${PROGRAM}/macrocycles/1/attachable-workouts`);
    expect(offered.statusCode).toBe(200);
    expect(offered.json()).toEqual([]);
    const res = await injectAs(
      USER_ALICE,
      'POST',
      `/programs/${PROGRAM}/macrocycles/1/workouts/3/attach`,
      { sourceMacrocycleId: workout.macrocycleId, sourceWorkoutNum: workout.workoutNum },
      aliceId,
    );
    expect(res.statusCode).toBe(404);
    expect(await owner.liftRecord.count({ where: { userId: USER_BOB, program: NON_CYCLE_PROGRAM } })).toBe(2);
  });

  it('rolls the whole move back when the append lands fewer sets than it deleted', async () => {
    const { macrocycleId, workout } = await setUp(USER_CAROL);
    // The real append, short one set: it writes the rest, so the rollback has something to undo.
    const append = PrismaLiftRecordRepository.prototype.appendLiftRecords;
    const spy = jest
      .spyOn(PrismaLiftRecordRepository.prototype, 'appendLiftRecords')
      .mockImplementationOnce(function (this: PrismaLiftRecordRepository, program, records, options) {
        return append.call(this, program, records.slice(0, -1), options);
      });
    try {
      const res = await injectAs(
        USER_CAROL,
        'POST',
        `/programs/${PROGRAM}/macrocycles/1/workouts/2/attach`,
        { sourceMacrocycleId: workout.macrocycleId, sourceWorkoutNum: workout.workoutNum },
        macrocycleId,
      );
      expect(res.statusCode).toBe(409);
      expect(res.json()).toMatchObject({ code: 'workout-move-incomplete' });
    } finally {
      spy.mockRestore();
    }
    // Nothing moved: both sets are still the non-cycle workout's, and none is under workout 2.
    expect(await owner.liftRecord.count({ where: { userId: USER_CAROL, program: NON_CYCLE_PROGRAM } })).toBe(2);
    expect(await owner.liftRecord.count({ where: { userId: USER_CAROL, program: PROGRAM } })).toBe(0);
  });
});
