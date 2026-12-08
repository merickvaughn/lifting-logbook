// Real-Postgres E2E suite for program-day groups (#1743), as saved-group.db.e2e.spec.ts is for
// saved groups. Postgres is provisioned by jest.global-setup.js:
//   - `app` boots against the restricted lifting_app role, so every HTTP assertion below runs
//     through RlsInterceptor and forced row-level security, as production does;
//   - `prisma` is the owner connection, used only to set up and clean up across synthetic users.
// The row-level-security policy itself is proven in rls.db.e2e.spec.ts.
import 'reflect-metadata';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { PrismaClient } from '@prisma/client';
import { ProgramDayGroupResponse, WorkoutResponse } from '@lifting-logbook/types';
import { injectPage } from '../testing/macrocycle-id';
import { createTestApp } from '../testing/create-test-app';

// See programs.db.e2e.spec.ts (#567): headroom for a contended full-suite Windows run.
const DB_E2E_HOOK_TIMEOUT_MS = 30_000;

const USER_OWNER = 'db-e2e-program-day-groups';
const USER_OTHER = 'db-e2e-program-day-groups-other';
const USERS = [USER_OWNER, USER_OTHER];

const APP_ROLE_URL = process.env.LIFTING_TC_DATABASE_URL;
const OWNER_DATABASE_URL = process.env.LIFTING_TC_OWNER_DATABASE_URL;
const describeOrSkip = APP_ROLE_URL && OWNER_DATABASE_URL ? describe : describe.skip;
// Only read inside the guarded describe, so the '' fallbacks never run (as in rls.db.e2e.spec.ts).
const OWNER_URL = OWNER_DATABASE_URL ?? '';

// Leangains, a preset program: Day A (offset 0) plans Bench Press, Weighted Pull-ups, Incline DB
// Press and Cable Row.
const PROGRAM = 'leangains';
const BASE = `/programs/${PROGRAM}/day-groups`;
const PUSH_PULL = [{ lift: 'Bench Press' }, { lift: 'Cable Row' }];

async function cleanUsers(prisma: PrismaClient): Promise<void> {
  const where = { userId: { in: USERS } };
  await prisma.programDayGroup.deleteMany({ where });
  await prisma.workoutLiftOverride.deleteMany({ where });
  await prisma.macrocycleScheduledWorkout.deleteMany({ where });
  await prisma.macrocycle.deleteMany({ where });
  await prisma.macrocycleDashboard.deleteMany({ where });
  await prisma.userSettings.deleteMany({ where });
  await prisma.customLift.deleteMany({ where });
}

describeOrSkip('Program-day groups HTTP (e2e, PrismaRepositoryFactory, #1743)', () => {
  let app: NestFastifyApplication;
  let prisma: PrismaClient;

  const as = (user: string) => (method: string, url: string, body?: unknown) =>
    injectPage(app, {
      method: method as 'GET',
      url,
      headers:
        body === undefined
          ? { authorization: `Bearer ${user}` }
          : { 'content-type': 'application/json', authorization: `Bearer ${user}` },
      ...(body === undefined ? {} : { payload: JSON.stringify(body) }),
    });
  const owner = as(USER_OWNER);
  const other = as(USER_OTHER);

  /** Starts the user's leangains macrocycle, so its workouts take overrides. */
  async function initialize(request: ReturnType<typeof as>): Promise<void> {
    expect((await request('POST', `/programs/${PROGRAM}/macrocycles/initialize`, {})).statusCode).toBe(201);
  }

  async function create(request = owner, lifts: unknown = PUSH_PULL): Promise<ProgramDayGroupResponse> {
    const res = await request('POST', BASE, { offset: 0, lifts });
    expect(res.statusCode).toBe(201);
    return res.json() as ProgramDayGroupResponse;
  }

  beforeAll(async () => {
    // Allowed by jest.env.setup.js Proxy because value === LIFTING_TC_DATABASE_URL.
    process.env.DATABASE_URL = APP_ROLE_URL;
    prisma = new PrismaClient({ datasources: { db: { url: OWNER_URL } } });
    await cleanUsers(prisma);

    app = await createTestApp();
  }, DB_E2E_HOOK_TIMEOUT_MS);

  afterAll(async () => {
    await app?.close();
    await cleanUsers(prisma).catch(() => undefined);
    await prisma?.$disconnect();
  }, DB_E2E_HOOK_TIMEOUT_MS);

  beforeEach(async () => {
    await cleanUsers(prisma);
  }, DB_E2E_HOOK_TIMEOUT_MS);

  it('creates, lists and deletes a group as the restricted role', async () => {
    const created = await create();
    const stored = await prisma.programDayGroup.findUniqueOrThrow({ where: { id: created.id } });
    expect(stored).toMatchObject({ userId: USER_OWNER, program: PROGRAM, offset: 0, lifts: PUSH_PULL });

    expect((await owner('GET', BASE)).json()).toEqual([created]);

    expect((await owner('DELETE', `${BASE}/${created.id}`)).statusCode).toBe(204);
    expect(await prisma.programDayGroup.count({ where: { userId: USER_OWNER } })).toBe(0);
  });

  it('stores a custom lift by its id, and an occurrence above 0', async () => {
    const lift = await owner('POST', '/lifts/custom', { name: 'Zercher Lunge', classification: 'accessory' });
    const { id } = lift.json() as { id: string };
    const created = await create(owner, [{ lift: 'Bench Press', occurrence: 1 }, { lift: 'Zercher Lunge' }]);
    expect(await prisma.programDayGroup.findUniqueOrThrow({ where: { id: created.id } })).toMatchObject({
      lifts: [{ lift: 'Bench Press', occurrence: 1 }, { lift: id }],
    });
  });

  it("answers 409 on a lift another group of the day has, and 404 on an unknown id", async () => {
    await create();
    const overlap = await owner('POST', BASE, { offset: 0, lifts: [{ lift: 'Cable Row' }, { lift: 'Weighted Pull-ups' }] });
    expect(overlap.statusCode).toBe(409);
    expect(await prisma.programDayGroup.count({ where: { userId: USER_OWNER } })).toBe(1);
    const unknown = '00000000-0000-4000-8000-000000000000';
    expect((await owner('DELETE', `${BASE}/${unknown}`)).statusCode).toBe(404);
  });

  it("neither lists, deletes nor applies another user's group", async () => {
    const mine = await create();
    await initialize(other);
    expect((await other('GET', BASE)).json()).toEqual([]);
    expect((await other('DELETE', `${BASE}/${mine.id}`)).statusCode).toBe(404);
    // Another user's workout on the day isn't grouped, and can't opt out of the owner's group.
    const theirs = (await other('GET', `/programs/${PROGRAM}/workouts/1`)).json() as WorkoutResponse;
    expect(theirs.lifts.length).toBeGreaterThan(0);
    expect(theirs.lifts.some((l) => l.group !== undefined)).toBe(false);
    const optOut = await other('POST', `/programs/${PROGRAM}/macrocycles/1/workouts/1/lift-overrides`, {
      action: 'ungroup',
      lift: mine.id,
    });
    expect(optOut.statusCode).toBe(404);
    expect(optOut.json()).toMatchObject({ code: 'program-day-group-not-found' });
    // A user may group the same lifts on the same day of their own.
    await create(other);
    expect(await prisma.programDayGroup.count({ where: { userId: { in: USERS } } })).toBe(2);
  });

  it('groups the workout on the day, and an opt-out stored as an ungroup override ungroups it', async () => {
    await initialize(owner);
    const { id } = await create();
    const workout = async () => ((await owner('GET', `/programs/${PROGRAM}/workouts/1`)).json() as WorkoutResponse).lifts;
    const grouped = (await workout()).filter((l) => l.dayGroupId === id).map((l) => [l.lift, l.group]);
    expect(grouped).toEqual([
      ['Bench Press', 'A'],
      ['Cable Row', 'A'],
    ]);

    const saved = await owner('POST', `/programs/${PROGRAM}/macrocycles/1/workouts/1/lift-overrides`, { action: 'ungroup', lift: id });
    expect(saved.statusCode).toBe(201);
    expect(await prisma.workoutLiftOverride.findMany({ where: { userId: USER_OWNER }, select: { lift: true, action: true } })).toEqual([
      { lift: id, action: 'ungroup' },
    ]);
    expect((await workout()).some((l) => l.group !== undefined)).toBe(false);
  });
});
