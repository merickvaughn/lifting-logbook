// Real-Postgres E2E suite for changing a logged workout's date (#1997).
//
// The reschedule writes the workout's date override, then moves its logged sets. Both run in the
// request's one RLS transaction (rls.interceptor.ts), so when moving the sets fails the override
// rolls back too, and the workout and its sets stay on the old date together. Two failures are
// checked: the refused move (409 `workout-sets-collide`, a set logged on two dates) and a database
// error raised by the sets' UPDATE itself, from a restrictive RLS policy that raises only in one
// test user's requests. Seeding the policy and cleanup use the owner; every request runs as
// lifting_app, the restricted role.
import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { PrismaClient } from '@prisma/client';
import type { LiftRecordResponse, WorkoutResponse } from '@lifting-logbook/types';
import { MACROCYCLE_ID_HEADER } from '@lifting-logbook/types/values';
import { createTestApp } from '../testing/create-test-app';

const APP_ROLE_URL = process.env.LIFTING_TC_DATABASE_URL;
const OWNER_TC_URL = process.env.LIFTING_TC_OWNER_DATABASE_URL;
const describeOrSkip = APP_ROLE_URL && OWNER_TC_URL ? describe : describe.skip;
// Only read inside the guarded describe block, where both are set.
const OWNER_URL = OWNER_TC_URL ?? '';
const APP_DB_URL = APP_ROLE_URL ?? '';

// See #567: full-suite Windows runs can push a seeding hook past Jest's 5s default.
const DB_E2E_HOOK_TIMEOUT_MS = 30_000;

const PROGRAM = '5-3-1';
const base = `/programs/${PROGRAM}`;
const USERS = ['reschedule-db-moves', 'reschedule-db-collide', 'reschedule-db-fails'] as const;
const FAILING_USER = 'reschedule-db-fails';
const FAILURE = 'moving the sets failed (#1997 test)';
const POLICY = 'test_1997_move_fails';
const FUNCTION = 'test_1997_fail_move';

async function cleanup(owner: PrismaClient): Promise<void> {
  await owner.$executeRawUnsafe(`DROP POLICY IF EXISTS "${POLICY}" ON "lift_record"`);
  await owner.$executeRawUnsafe(`DROP FUNCTION IF EXISTS ${FUNCTION}()`);
  const where = { userId: { in: [...USERS] } };
  await owner.liftRecord.deleteMany({ where });
  await owner.workoutDateOverride.deleteMany({ where });
  await owner.macrocycleScheduledWorkout.deleteMany({ where });
  await owner.trainingMax.deleteMany({ where });
  await owner.trainingMaxHistory.deleteMany({ where });
  await owner.macrocycle.deleteMany({ where });
  await owner.macrocycleDashboard.deleteMany({ where });
  await owner.userSettings.deleteMany({ where });
}

describeOrSkip('changing a logged workout’s date (full app, lifting_app role)', () => {
  let app: NestFastifyApplication;
  let owner: PrismaClient;

  beforeAll(async () => {
    owner = new PrismaClient({ datasources: { db: { url: OWNER_URL } } });
    await cleanup(owner);
    await owner.$executeRawUnsafe(
      `CREATE FUNCTION ${FUNCTION}() RETURNS boolean LANGUAGE plpgsql AS $$
       BEGIN RAISE EXCEPTION '${FAILURE}'; END $$`,
    );
    // Raises on the sets' UPDATE in one user's requests only, so the other tests and suites update
    // as usual. Keyed on the session through CASE, as workout-skip-read.db.e2e.spec.ts explains.
    await owner.$executeRawUnsafe(
      `CREATE POLICY "${POLICY}" ON "lift_record" AS RESTRICTIVE FOR UPDATE
       USING (CASE WHEN current_setting('app.current_user_id', true) = '${FAILING_USER}' THEN ${FUNCTION}() ELSE true END)`,
    );
    process.env.DATABASE_URL = APP_DB_URL;
    app = await createTestApp();
  }, DB_E2E_HOOK_TIMEOUT_MS);

  afterAll(async () => {
    await app?.close();
    await cleanup(owner);
    await owner.$disconnect();
  }, DB_E2E_HOOK_TIMEOUT_MS);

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
    const log = async (date: string, setNum: number) => {
      const body = { macrocycleNum: 1, workoutNum: 1, date, lift: 'Squat', setNum, weight: 225, reps: 5 };
      expect((await inject('POST', `${base}/lift-records`, body, id)).statusCode).toBe(201);
    };
    const reschedule = (newDate: string) => inject('PATCH', `${base}/macrocycles/1/workouts/1/reschedule`, { newDate }, id);
    const setDates = async () =>
      ((await inject('GET', `${base}/lift-records`)).json() as LiftRecordResponse[]).map((r) => r.date.slice(0, 10)).sort();
    const workoutDate = async () => ((await inject('GET', `${base}/workouts/1`)).json() as WorkoutResponse).date.slice(0, 10);
    return { log, reschedule, setDates, workoutDate };
  };

  it('moves the sets with the workout', async () => {
    const user = await as('reschedule-db-moves');
    await user.log('2026-01-05', 1);
    await user.log('2026-01-05', 2);

    expect((await user.reschedule('2026-01-06')).statusCode).toBe(204);

    expect(await user.workoutDate()).toBe('2026-01-06');
    expect(await user.setDates()).toEqual(['2026-01-06', '2026-01-06']);
  });

  it('leaves the override and the sets on the old date when the move is refused', async () => {
    const user = await as('reschedule-db-collide');
    await user.log('2026-01-05', 1);
    await user.log('2026-01-06', 1);
    const before = await user.workoutDate();

    const res = await user.reschedule('2026-01-08');

    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ code: 'workout-sets-collide' });
    expect(await user.workoutDate()).toBe(before);
    expect(await owner.workoutDateOverride.count({ where: { userId: 'reschedule-db-collide' } })).toBe(0);
    expect(await user.setDates()).toEqual(['2026-01-05', '2026-01-06']);
  });

  it('leaves both on the old date when the database fails the sets’ update', async () => {
    const user = await as(FAILING_USER);
    await user.log('2026-01-05', 1);
    const before = await user.workoutDate();
    const errorSpy = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    try {
      expect((await user.reschedule('2026-01-07')).statusCode).toBe(500);
    } finally {
      errorSpy.mockRestore();
    }

    expect(await owner.workoutDateOverride.count({ where: { userId: FAILING_USER } })).toBe(0);
    expect(await user.workoutDate()).toBe(before);
    expect(await user.setDates()).toEqual(['2026-01-05']);
  });
});
