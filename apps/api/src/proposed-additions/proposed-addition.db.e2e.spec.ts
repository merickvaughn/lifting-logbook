// spec: requirement-237, requirement-243
// Real-Postgres E2E suite for proposed additions (#2853). Postgres is provisioned by
// jest.global-setup.js:
//   - `app` boots against the restricted lifting_app role, so every HTTP assertion below runs
//     through RlsInterceptor and forced row-level security, as production does;
//   - `prisma` is the owner connection, used only to set up and clean up across synthetic users.
import 'reflect-metadata';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { PrismaClient } from '@prisma/client';
import { ProposedAdditionResponse } from '@lifting-logbook/types';
import { injectPage } from '../testing/macrocycle-id';
import { createTestApp } from '../testing/create-test-app';

// See programs.db.e2e.spec.ts (#567): headroom for a contended full-suite Windows run.
const DB_E2E_HOOK_TIMEOUT_MS = 30_000;

const USER_OWNER = 'db-e2e-proposed-additions';
const USER_OTHER = 'db-e2e-proposed-additions-other';
const USERS = [USER_OWNER, USER_OTHER];

const APP_ROLE_URL = process.env.LIFTING_TC_DATABASE_URL;
const OWNER_DATABASE_URL = process.env.LIFTING_TC_OWNER_DATABASE_URL;
const describeOrSkip = APP_ROLE_URL && OWNER_DATABASE_URL ? describe : describe.skip;
// Only read inside the guarded describe, so the '' fallback never runs (as in rls.db.e2e.spec.ts).
const OWNER_URL = OWNER_DATABASE_URL ?? '';

const ROW = {
  week: 1,
  offset: 0,
  lift: 'Squat',
  increment: 5,
  order: 1,
  sets: 3,
  reps: 5,
  amrap: false,
  warmUpPct: '0.4,0.5,0.6',
  wtDecrementPct: 0.1,
  activation: 'n/a',
};

async function cleanUsers(prisma: PrismaClient): Promise<void> {
  const where = { userId: { in: USERS } };
  await prisma.proposedAddition.deleteMany({ where });
  await prisma.customProgram.deleteMany({ where });
}

describeOrSkip('Proposed additions HTTP (e2e, PrismaRepositoryFactory, #2853)', () => {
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
  });

  async function program(request = owner): Promise<string> {
    const res = await request('POST', '/programs/custom', { name: 'LG', specs: [ROW] });
    expect(res.statusCode).toBe(201);
    return (res.json() as { id: string }).id;
  }

  it('creates, edits and deletes an entry, scoped to its owner', async () => {
    const programId = await program();
    const created = await owner('POST', '/proposed-additions', { lift: 'Face Pull', programId, day: 2 });
    expect(created.statusCode).toBe(201);
    const entry = created.json() as ProposedAdditionResponse;

    expect((await other('GET', '/proposed-additions')).json()).toEqual([]);
    expect((await other('PATCH', `/proposed-additions/${entry.id}`, { note: 'mine' })).statusCode).toBe(404);
    expect((await other('DELETE', `/proposed-additions/${entry.id}`)).statusCode).toBe(404);
    expect((await other('POST', '/proposed-additions', { lift: 'Face Pull', programId })).statusCode).toBe(400);

    const edited = await owner('PATCH', `/proposed-additions/${entry.id}`, { note: 'later' });
    expect(edited.json()).toMatchObject({ programId, day: 2, note: 'later' });
    expect((await owner('DELETE', `/proposed-additions/${entry.id}`)).statusCode).toBe(204);
    expect(await prisma.proposedAddition.count({ where: { userId: USER_OWNER } })).toBe(0);
  });

  it('keeps an entry with no program and no day once its program is deleted', async () => {
    const programId = await program();
    const entry = (await owner('POST', '/proposed-additions', { lift: 'Face Pull', programId, day: 2 })).json() as ProposedAdditionResponse;
    expect((await owner('DELETE', `/programs/custom/${programId}`)).statusCode).toBe(204);

    const [listed] = (await owner('GET', '/proposed-additions')).json() as ProposedAdditionResponse[];
    expect(listed).toEqual({ ...entry, programId: null, day: null });
    // ON DELETE SET NULL leaves the day in the row; a later edit clears it.
    await owner('PATCH', `/proposed-additions/${entry.id}`, { note: 'still here' });
    const row = await prisma.proposedAddition.findUniqueOrThrow({ where: { id: entry.id } });
    expect(row).toMatchObject({ programId: null, day: null, note: 'still here' });
  });
});
