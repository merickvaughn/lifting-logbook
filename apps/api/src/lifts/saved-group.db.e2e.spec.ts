// Real-Postgres E2E suite for saved groups (#1742), as barbell-complex.db.e2e.spec.ts is for
// complexes. Postgres is provisioned by jest.global-setup.js:
//   - `app` boots against the restricted lifting_app role, so every HTTP assertion below runs
//     through RlsInterceptor and forced row-level security, as production does;
//   - `prisma` is the owner connection, used only to set up and clean up across synthetic users.
// The row-level-security policy itself is proven in rls.db.e2e.spec.ts.
import 'reflect-metadata';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { PrismaClient } from '@prisma/client';
import { SavedGroupResponse } from '@lifting-logbook/types';
import { PrismaBarbellComplexRepository } from '../adapters/prisma/barbell-complex.repository';
import { PrismaSavedGroupRepository } from '../adapters/prisma/saved-group.repository';
import { BarbellComplexConflictError, SavedGroupConflictError } from '../ports/errors';
import { injectPage } from '../testing/macrocycle-id';
import { createTestApp } from '../testing/create-test-app';

// See programs.db.e2e.spec.ts (#567): headroom for a contended full-suite Windows run.
const DB_E2E_HOOK_TIMEOUT_MS = 30_000;

const USER_OWNER = 'db-e2e-saved-groups';
const USER_OTHER = 'db-e2e-saved-groups-other';
const USERS = [USER_OWNER, USER_OTHER];

const APP_ROLE_URL = process.env.LIFTING_TC_DATABASE_URL;
const OWNER_DATABASE_URL = process.env.LIFTING_TC_OWNER_DATABASE_URL;
const describeOrSkip = APP_ROLE_URL && OWNER_DATABASE_URL ? describe : describe.skip;
// Only read inside the guarded describe, so the '' fallbacks never run (as in rls.db.e2e.spec.ts).
const OWNER_URL = OWNER_DATABASE_URL ?? '';

const PUSH_PULL = ['Bench Press', 'Barbell Row'];

async function cleanUsers(prisma: PrismaClient): Promise<void> {
  const where = { userId: { in: USERS } };
  await prisma.savedGroup.deleteMany({ where });
  await prisma.barbellComplex.deleteMany({ where });
  await prisma.customLift.deleteMany({ where });
}

describeOrSkip('Saved groups HTTP (e2e, PrismaRepositoryFactory, #1742)', () => {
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

  async function create(name: string, request = owner, lifts = PUSH_PULL): Promise<SavedGroupResponse> {
    const res = await request('POST', '/lifts/groups', { name, lifts });
    expect(res.statusCode).toBe(201);
    return res.json() as SavedGroupResponse;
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

  it('creates, lists, updates and deletes a group as the restricted role', async () => {
    const created = await create('Push Pull');
    const stored = await prisma.savedGroup.findUniqueOrThrow({ where: { id: created.id } });
    expect(stored).toMatchObject({ userId: USER_OWNER, name: 'Push Pull', lifts: PUSH_PULL });

    expect((await owner('GET', '/lifts/groups')).json()).toEqual([created]);

    const lifts = ['Dip', 'Face Pull', 'Hammer Curl'];
    const updated = await owner('PATCH', `/lifts/groups/${created.id}`, { name: 'Arm circuit', lifts });
    expect(updated.statusCode).toBe(200);
    expect(updated.json()).toMatchObject({ id: created.id, name: 'Arm circuit' });
    expect(await prisma.savedGroup.findUniqueOrThrow({ where: { id: created.id } })).toMatchObject({ lifts });

    expect((await owner('DELETE', `/lifts/groups/${created.id}`)).statusCode).toBe(204);
    expect(await prisma.savedGroup.count({ where: { userId: USER_OWNER } })).toBe(0);
  });

  it('stores a custom lift by its id', async () => {
    const lift = await owner('POST', '/lifts/custom', { name: 'Zercher Lunge', classification: 'accessory' });
    const { id } = lift.json() as { id: string };
    const created = await create('Legs', owner, ['Front Squat', 'Zercher Lunge']);
    expect(await prisma.savedGroup.findUniqueOrThrow({ where: { id: created.id } })).toMatchObject({
      lifts: ['Front Squat', id],
    });
  });

  it("answers 409 on a group's or a complex's name, in any case, and 404 on an unknown id", async () => {
    await create('Push Pull');
    const second = await create('Arms', owner, ['Dip', 'Hammer Curl']);
    expect((await owner('POST', '/lifts/groups', { name: 'Push Pull', lifts: PUSH_PULL })).statusCode).toBe(409);
    // Another case is refused too.
    expect((await owner('POST', '/lifts/groups', { name: 'push pull', lifts: PUSH_PULL })).statusCode).toBe(409);
    expect((await owner('PATCH', `/lifts/groups/${second.id}`, { name: 'PUSH PULL' })).statusCode).toBe(409);
    const complex = { name: 'Bear', components: [{ lift: 'Deadlift', reps: 5 }, { lift: 'Front Squat', reps: 5 }] };
    expect((await owner('POST', '/lifts/complexes', complex)).statusCode).toBe(201);
    expect((await owner('POST', '/lifts/groups', { name: 'BEAR', lifts: PUSH_PULL })).statusCode).toBe(409);
    const unknown = '00000000-0000-4000-8000-000000000000';
    expect((await owner('PATCH', `/lifts/groups/${unknown}`, { name: 'Legs' })).statusCode).toBe(404);
    expect((await owner('DELETE', `/lifts/groups/${unknown}`)).statusCode).toBe(404);
  });

  const rows = async () => {
    const where = { userId: USER_OWNER };
    return (await prisma.savedGroup.count({ where })) + (await prisma.barbellComplex.count({ where }));
  };
  const codesOf = (responses: { statusCode: number }[]) => responses.map((res) => res.statusCode).sort();

  it('lets one of two concurrent groups `Arms` and `arms` through (#1813)', async () => {
    const responses = await Promise.all([
      owner('POST', '/lifts/groups', { name: 'Arms', lifts: PUSH_PULL }),
      owner('POST', '/lifts/groups', { name: 'arms', lifts: PUSH_PULL }),
    ]);
    expect(codesOf(responses)).toEqual([201, 409]);
    expect(await rows()).toBe(1);
  });

  it('lets one of a concurrent group `Bear` and complex `bear` through (#1813)', async () => {
    const complex = { name: 'bear', components: [{ lift: 'Deadlift', reps: 5 }, { lift: 'Front Squat', reps: 5 }] };
    const responses = await Promise.all([
      owner('POST', '/lifts/groups', { name: 'Bear', lifts: PUSH_PULL }),
      owner('POST', '/lifts/complexes', complex),
    ]);
    expect(codesOf(responses)).toEqual([201, 409]);
    expect(await rows()).toBe(1);
  });

  // The repositories alone, past the controller's read-then-write check, as a save that lost the
  // race to another would meet them (#1813).
  it('refuses, in the database, a name another group or complex has in another case (#1813)', async () => {
    const groups = new PrismaSavedGroupRepository(prisma, USER_OWNER);
    const complexes = new PrismaBarbellComplexRepository(prisma, USER_OWNER);
    const arms = await groups.create({ name: 'Arms', lifts: PUSH_PULL });
    await expect(groups.create({ name: 'arms', lifts: PUSH_PULL })).rejects.toBeInstanceOf(SavedGroupConflictError);
    await expect(
      complexes.create({ name: 'ARMS', components: [{ lift: 'Deadlift', reps: 5 }], interval: null, trainingMax: null }),
    ).rejects.toBeInstanceOf(SavedGroupConflictError);

    const bear = await complexes.create({
      name: 'Bear', components: [{ lift: 'Deadlift', reps: 5 }], interval: null, trainingMax: null,
    });
    await expect(groups.create({ name: 'bear', lifts: PUSH_PULL })).rejects.toBeInstanceOf(BarbellComplexConflictError);
    await expect(groups.update(arms.id, { name: 'BEAR' })).rejects.toBeInstanceOf(BarbellComplexConflictError);
    await expect(complexes.update(bear.id, { name: 'aRmS' })).rejects.toBeInstanceOf(SavedGroupConflictError);
    // A rename to another case of its own name is not a clash.
    expect(await groups.update(arms.id, { name: 'ARMS' })).toMatchObject({ name: 'ARMS' });
  });

  it("neither lists nor changes another user's group, and lets both users use one name", async () => {
    const mine = await create('Push Pull');
    expect((await other('GET', '/lifts/groups')).json()).toEqual([]);
    expect((await other('PATCH', `/lifts/groups/${mine.id}`, { name: 'Taken' })).statusCode).toBe(404);
    expect((await other('DELETE', `/lifts/groups/${mine.id}`)).statusCode).toBe(404);
    await create('Push Pull', other);
    expect(await prisma.savedGroup.findUniqueOrThrow({ where: { id: mine.id } })).toMatchObject({ name: 'Push Pull' });
    expect(await prisma.savedGroup.count({ where: { userId: { in: USERS } } })).toBe(2);
  });
});
