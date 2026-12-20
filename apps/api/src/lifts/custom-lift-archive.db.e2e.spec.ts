// Real-Postgres E2E suite for archiving custom lifts (#1137). Postgres is provisioned by
// jest.global-setup.js. As in lift-alias.db.e2e.spec.ts, `app` runs as the restricted lifting_app
// role (forced row-level security applies) and `owner` is used only to read stored rows and clean up.
import 'reflect-metadata';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { PrismaClient } from '@prisma/client';
import type { CustomLiftResponse, MissingTrainingMaxResponse } from '@lifting-logbook/types';
import { createTestApp } from '../testing/create-test-app';

// See programs.db.e2e.spec.ts (#567): headroom for a contended full-suite Windows run.
const DB_E2E_HOOK_TIMEOUT_MS = 30_000;

const USER_ALICE = 'db-e2e-lift-archive-alice';
const USER_BOB = 'db-e2e-lift-archive-bob';
const USERS = [USER_ALICE, USER_BOB];

const APP_ROLE_URL = process.env.LIFTING_TC_DATABASE_URL;
const OWNER_DATABASE_URL = process.env.LIFTING_TC_OWNER_DATABASE_URL;
const describeOrSkip = APP_ROLE_URL && OWNER_DATABASE_URL ? describe : describe.skip;
// Only read inside the guarded describe, so the '' fallback never runs (as in rls.db.e2e.spec.ts).
const OWNER_URL = OWNER_DATABASE_URL ?? '';

describeOrSkip('Archiving custom lifts (e2e, lifting_app role, #1137)', () => {
  let app: NestFastifyApplication;
  let owner: PrismaClient;

  beforeAll(async () => {
    owner = new PrismaClient({ datasources: { db: { url: OWNER_URL } } });
    await owner.liftRecord.deleteMany({ where: { userId: { in: USERS } } });
    await owner.customLift.deleteMany({ where: { userId: { in: USERS } } });
    // Allowed by jest.env.setup.js Proxy because value === LIFTING_TC_DATABASE_URL.
    process.env.DATABASE_URL = APP_ROLE_URL;
    app = await createTestApp();
  }, DB_E2E_HOOK_TIMEOUT_MS);

  afterAll(async () => {
    await app?.close().catch(() => undefined);
    await owner?.liftRecord.deleteMany({ where: { userId: { in: USERS } } }).catch(() => undefined);
    await owner?.customLift.deleteMany({ where: { userId: { in: USERS } } }).catch(() => undefined);
    await owner?.$disconnect().catch(() => undefined);
  }, DB_E2E_HOOK_TIMEOUT_MS);

  beforeEach(async () => {
    await owner.liftRecord.deleteMany({ where: { userId: { in: USERS } } });
    await owner.customLift.deleteMany({ where: { userId: { in: USERS } } });
  }, DB_E2E_HOOK_TIMEOUT_MS);

  const send = (user: string, method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, body?: unknown) =>
    app.getHttpAdapter().getInstance().inject({
      method,
      url,
      headers: { authorization: `Bearer ${user}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      ...(body === undefined ? {} : { payload: JSON.stringify(body) }),
    });

  const createLift = async (user: string, name: string): Promise<CustomLiftResponse> => {
    const res = await send(user, 'POST', '/lifts/custom', { name, classification: 'accessory' });
    expect(res.statusCode).toBe(201);
    return res.json() as CustomLiftResponse;
  };

  it('deleting a lift sets archivedAt and keeps the row', async () => {
    const lift = await createLift(USER_ALICE, 'Zercher Hold');
    expect((await send(USER_ALICE, 'DELETE', `/lifts/custom/${lift.id}`)).statusCode).toBe(204);

    const rows = await owner.customLift.findMany({ where: { userId: USER_ALICE } });
    expect(rows.map((r) => [r.id, r.name, r.archivedAt instanceof Date])).toEqual([[lift.id, 'Zercher Hold', true]]);
    // A second delete finds nothing live, as a deleted lift did before.
    expect((await send(USER_ALICE, 'DELETE', `/lifts/custom/${lift.id}`)).statusCode).toBe(404);
  });

  it('hides an archived lift from the list the pickers read', async () => {
    const keep = await createLift(USER_ALICE, 'Belt Squat');
    const gone = await createLift(USER_ALICE, 'Zercher Hold');
    await send(USER_ALICE, 'DELETE', `/lifts/custom/${gone.id}`);

    const list = (await send(USER_ALICE, 'GET', '/lifts/custom')).json() as CustomLiftResponse[];
    expect(list.map((l) => l.id)).toEqual([keep.id]);
  });

  it("still resolves an archived lift's name for its owner, and not for another user", async () => {
    const lift = await createLift(USER_ALICE, 'Zercher Hold');
    await send(USER_ALICE, 'DELETE', `/lifts/custom/${lift.id}`);

    const mine = (await send(USER_ALICE, 'GET', '/lifts/custom?includeArchived=true')).json() as CustomLiftResponse[];
    expect(mine).toEqual([expect.objectContaining({ id: lift.id, name: 'Zercher Hold', archivedAt: expect.any(String) })]);
    const bobs = (await send(USER_BOB, 'GET', '/lifts/custom?includeArchived=true')).json() as CustomLiftResponse[];
    expect(bobs.some((l) => l.id === lift.id)).toBe(false);
  });

  it("refuses a rename to a deleted lift's name, saying so, and the deleted lift keeps it (#1293)", async () => {
    const gone = await createLift(USER_ALICE, 'Zercher Hold');
    await send(USER_ALICE, 'DELETE', `/lifts/custom/${gone.id}`);
    const live = await createLift(USER_ALICE, 'Belt Squat');

    const res = await send(USER_ALICE, 'PATCH', `/lifts/custom/${live.id}`, { name: 'Zercher Hold' });
    expect(res.statusCode).toBe(409);
    expect(res.json().message).toMatch(/you deleted/);
    const row = await owner.customLift.findFirst({ where: { id: live.id } });
    expect(row?.name).toBe('Belt Squat');
  });

  it('a rename of a deleted lift answers not found, and changes nothing', async () => {
    const lift = await createLift(USER_ALICE, 'Zercher Hold');
    await send(USER_ALICE, 'DELETE', `/lifts/custom/${lift.id}`);

    expect((await send(USER_ALICE, 'PATCH', `/lifts/custom/${lift.id}`, { name: 'Zercher Carry' })).statusCode).toBe(404);
    expect((await owner.customLift.findFirst({ where: { id: lift.id } }))?.name).toBe('Zercher Hold');
  });

  it("creating a lift with an archived lift's name restores that lift, keeping its id", async () => {
    const lift = await createLift(USER_ALICE, 'Zercher Hold');
    await send(USER_ALICE, 'DELETE', `/lifts/custom/${lift.id}`);

    const again = await createLift(USER_ALICE, 'Zercher Hold');
    expect(again.id).toBe(lift.id);
    expect(again.archivedAt).toBeUndefined();
    expect(await owner.customLift.count({ where: { userId: USER_ALICE } })).toBe(1);
    const list = (await send(USER_ALICE, 'GET', '/lifts/custom')).json() as CustomLiftResponse[];
    expect(list.map((l) => l.id)).toEqual([lift.id]);
    // A live name is still refused.
    expect((await send(USER_ALICE, 'POST', '/lifts/custom', { name: 'Zercher Hold', classification: 'accessory' })).statusCode).toBe(409);
    // Another lifter's archived lift has no say over this name.
    expect((await createLift(USER_BOB, 'Zercher Hold')).id).not.toBe(lift.id);
  });

  // #1293: a deleted lift's sets store its id, and the missing-max prompts still name it.
  it("names a deleted lift's sets by the lift's name on the missing training max list", async () => {
    const lift = await createLift(USER_ALICE, 'Zercher Hold');
    await owner.liftRecord.create({
      data: {
        userId: USER_ALICE,
        program: '5-3-1',
        macrocycleNum: 1,
        workoutNum: 1,
        date: new Date('2026-11-03T00:00:00.000Z'),
        lift: lift.id,
        setNum: 1,
        weight: 135,
        reps: 5,
        notes: '',
      },
    });
    expect((await send(USER_ALICE, 'DELETE', `/lifts/custom/${lift.id}`)).statusCode).toBe(204);

    const res = await send(USER_ALICE, 'GET', '/programs/5-3-1/training-maxes/missing');
    expect(res.statusCode).toBe(200);
    const missing = res.json() as MissingTrainingMaxResponse[];
    expect(missing.find((m) => m.lift === lift.id)?.name).toBe('Zercher Hold');
  });
});
