// Real-Postgres E2E suite for POST /macrocycles/next (#2316): moving to another program, and a
// failure partway through leaving nothing written.
//
// Postgres comes from jest.global-setup.js, which exposes LIFTING_TC_DATABASE_URL (the
// restricted lifting_app role) and LIFTING_TC_OWNER_DATABASE_URL (the owner). Seeding and cleanup
// use the owner; every request runs as lifting_app, in the one transaction the RLS interceptor
// opens per request, which is what makes the start all or nothing.
import 'reflect-metadata';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { PrismaClient } from '@prisma/client';
import type { NextMacrocycleResponse, StartNextMacrocycleRequest } from '@lifting-logbook/types';
import { createTestApp } from '../testing/create-test-app';
import { MacrocycleGenerationService } from './macrocycle-generation.service';

const APP_ROLE_URL = process.env.LIFTING_TC_DATABASE_URL;
const OWNER_TC_URL = process.env.LIFTING_TC_OWNER_DATABASE_URL;
const describeOrSkip = APP_ROLE_URL && OWNER_TC_URL ? describe : describe.skip;
// Only read inside the guarded describe block, where both are set.
const OWNER_URL = OWNER_TC_URL ?? '';
const APP_DB_URL = APP_ROLE_URL ?? '';

// See #567: full-suite Windows runs can push a seeding hook past Jest's 5s default.
const DB_E2E_HOOK_TIMEOUT_MS = 30_000;

const USER_MOVE = 'next-macrocycle-db-move';
const USER_FAIL = 'next-macrocycle-db-fail';
const USER_PREVIEW = 'next-macrocycle-db-preview';
const USER_OTHER = 'next-macrocycle-db-other';
const USERS = [USER_MOVE, USER_FAIL, USER_PREVIEW, USER_OTHER];

async function cleanup(owner: PrismaClient): Promise<void> {
  const where = { userId: { in: USERS } };
  await owner.macrocycle.deleteMany({ where });
  await owner.liftRecord.deleteMany({ where });
  await owner.macrocycleDashboard.deleteMany({ where });
  await owner.macrocycleScheduledWorkout.deleteMany({ where });
  await owner.trainingMax.deleteMany({ where });
  await owner.trainingMaxHistory.deleteMany({ where });
  await owner.userSettings.deleteMany({ where });
}

describeOrSkip('POST /macrocycles/next (full app, lifting_app role)', () => {
  let app: NestFastifyApplication;
  let owner: PrismaClient;

  const call = async (user: string, method: 'GET' | 'POST' | 'PATCH', url: string, payload?: unknown) => {
    const res = await app.getHttpAdapter().getInstance().inject({
      method,
      url,
      headers: { authorization: `Bearer ${user}`, ...(payload ? { 'content-type': 'application/json' } : {}) },
      ...(payload ? { payload: JSON.stringify(payload) } : {}),
    });
    return { status: res.statusCode, body: res.body ? res.json() : undefined };
  };

  /** 5/3/1 Macrocycle 1, active, with a Squat max. */
  const seed = async (user: string) => {
    expect((await call(user, 'POST', '/programs/5-3-1/macrocycles/initialize', { macrocycleDate: '2026-09-07' })).status).toBe(201);
    expect((await call(user, 'PATCH', '/users/me/settings', { activeProgram: '5-3-1' })).status).toBe(200);
    expect(
      (await call(user, 'PATCH', '/programs/5-3-1/training-maxes', { maxes: [{ lift: 'Squat', weight: 300, unit: 'lbs' }] })).status,
    ).toBe(200);
  };

  const moveToRpt: StartNextMacrocycleRequest = {
    fromProgram: '5-3-1',
    program: 'rpt',
    macrocycleDate: '2026-12-14',
    expectedMacrocycleNum: 1,
    trainingMaxes: [{ lift: 'Squat', weight: 305, unit: 'lbs' }],
  };

  beforeAll(async () => {
    owner = new PrismaClient({ datasources: { db: { url: OWNER_URL } } });
    await cleanup(owner);
    process.env.DATABASE_URL = APP_DB_URL;
    app = await createTestApp();
  }, DB_E2E_HOOK_TIMEOUT_MS);

  // A failed assertion mustn't leave a spy in place for the next test.
  afterEach(() => {
    jest.restoreAllMocks();
  });

  afterAll(async () => {
    await app?.close();
    await cleanup(owner);
    await owner.$disconnect();
  }, DB_E2E_HOOK_TIMEOUT_MS);

  it('ends the active program, starts the other on the date, and stores the chosen maxes', async () => {
    await seed(USER_MOVE);

    const res = await call(USER_MOVE, 'POST', '/macrocycles/next', moveToRpt);

    expect(res.status).toBe(201);
    expect((await call(USER_MOVE, 'GET', '/programs/5-3-1/macrocycles/current')).status).toBe(404);
    expect((await call(USER_MOVE, 'GET', '/programs/rpt/macrocycles/current')).status).toBe(200);
    const ended = await owner.macrocycle.findMany({ where: { userId: USER_MOVE, program: '5-3-1' } });
    expect(ended).toHaveLength(1);
    expect(ended[0]?.endDate).not.toBeNull();
    const started = await owner.macrocycle.findMany({ where: { userId: USER_MOVE, program: 'rpt' } });
    expect(started.map((m) => m.startDate.toISOString().slice(0, 10))).toEqual(['2026-12-14']);
    expect((await owner.userSettings.findUnique({ where: { userId: USER_MOVE } }))?.activeProgram).toBe('rpt');
    expect(
      await owner.trainingMax.findMany({ where: { userId: USER_MOVE, program: 'rpt' }, select: { lift: true, weight: true } }),
    ).toEqual([{ lift: 'Squat', weight: 305 }]);
  });

  it('writes nothing when starting the other program fails after the active one has ended', async () => {
    await seed(USER_FAIL);
    const snapshot = async () => ({
      macrocycles: await owner.macrocycle.findMany({ where: { userId: USER_FAIL }, orderBy: { program: 'asc' } }),
      dashboards: await owner.macrocycleDashboard.findMany({ where: { userId: USER_FAIL } }),
      maxes: await owner.trainingMax.findMany({ where: { userId: USER_FAIL }, orderBy: { lift: 'asc' } }),
      history: await owner.trainingMaxHistory.count({ where: { userId: USER_FAIL } }),
      settings: (await owner.userSettings.findUnique({ where: { userId: USER_FAIL } }))?.activeProgram,
    });
    const before = await snapshot();
    const failure = jest
      .spyOn(app.get(MacrocycleGenerationService), 'initializeFirstMacrocycle')
      .mockRejectedValueOnce(new Error('forced failure after the end'));
    const end = jest.spyOn(app.get(MacrocycleGenerationService), 'endMacrocycle');

    const res = await call(USER_FAIL, 'POST', '/macrocycles/next', moveToRpt);

    expect(res.status).toBe(500);
    // The end ran, so the rollback is what undid it.
    expect(end).toHaveBeenCalledTimes(1);
    expect(failure).toHaveBeenCalledTimes(1);
    expect(await snapshot()).toEqual(before);
  });

  it("suggests from the caller's own maxes only", async () => {
    await seed(USER_PREVIEW);
    // Another lifter's newer, heavier Squat, which the caller's preview must not see.
    await seed(USER_OTHER);
    expect(
      (await call(USER_OTHER, 'PATCH', '/programs/rpt/training-maxes', { maxes: [{ lift: 'Squat', weight: 500, unit: 'lbs' }] })).status,
    ).toBe(200);

    const res = await call(USER_PREVIEW, 'GET', '/macrocycles/next?program=rpt&from=5-3-1');

    expect(res.status).toBe(200);
    const squat = (res.body as NextMacrocycleResponse).maxes.find((m) => m.lift === 'Squat');
    expect(squat?.suggested?.weight).toBe(300);
    expect(squat?.suggested?.source.program).toBe('5-3-1');
  });
});
