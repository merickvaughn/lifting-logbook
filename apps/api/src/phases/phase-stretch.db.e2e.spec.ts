// Real-Postgres E2E suite for diet and training phases (#1562), as saved-group.db.e2e.spec.ts is
// for saved groups. Postgres is provisioned by jest.global-setup.js:
//   - `app` boots against the restricted lifting_app role, so every HTTP assertion below runs
//     through RlsInterceptor and forced row-level security, as production does;
//   - `prisma` is the owner connection, used only to set up and clean up across synthetic users.
// The row-level-security policy itself is proven in rls.db.e2e.spec.ts.
import 'reflect-metadata';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { PrismaClient } from '@prisma/client';
import { PhaseStretchResponse, PhasesOnDateResponse } from '@lifting-logbook/types';
import { PHASE_STRETCH_LOCK_NAMESPACE, PrismaPhaseStretchRepository } from '../adapters/prisma/phase-stretch.repository';
import { injectPage } from '../testing/macrocycle-id';
import { createTestApp } from '../testing/create-test-app';

// See programs.db.e2e.spec.ts (#567): headroom for a contended full-suite Windows run.
const DB_E2E_HOOK_TIMEOUT_MS = 30_000;

const USER_OWNER = 'db-e2e-phases';
const USER_OTHER = 'db-e2e-phases-other';
const USERS = [USER_OWNER, USER_OTHER];

const APP_ROLE_URL = process.env.LIFTING_TC_DATABASE_URL;
const OWNER_DATABASE_URL = process.env.LIFTING_TC_OWNER_DATABASE_URL;
const describeOrSkip = APP_ROLE_URL && OWNER_DATABASE_URL ? describe : describe.skip;
// Only read inside the guarded describe, so the '' fallbacks never run (as in rls.db.e2e.spec.ts).
const OWNER_URL = OWNER_DATABASE_URL ?? '';

async function cleanUsers(prisma: PrismaClient): Promise<void> {
  await prisma.phaseStretch.deleteMany({ where: { userId: { in: USERS } } });
}

describeOrSkip('Diet and training phases HTTP (e2e, PrismaRepositoryFactory, #1562)', () => {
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

  async function add(body: Record<string, unknown>, request = owner): Promise<PhaseStretchResponse> {
    const res = await request('POST', '/phases', body);
    expect(res.statusCode).toBe(201);
    return res.json() as PhaseStretchResponse;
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

  it('reads a Cut and a Strength stretch back by date, for their owner only', async () => {
    await add({ setting: 'diet', phase: 'cut', startDate: '2026-01-05', endDate: '2026-03-30' });
    await add({ setting: 'training', phase: 'strength', startDate: '2026-02-01' });

    const feb = (await owner('GET', '/phases/on/2026-02-10')).json() as PhasesOnDateResponse;
    expect(feb).toMatchObject({ diet: { phase: 'cut' }, training: { phase: 'strength' } });
    const apr = (await owner('GET', '/phases/on/2026-04-15')).json() as PhasesOnDateResponse;
    expect(apr).toMatchObject({ diet: null, training: { phase: 'strength' } });

    const others = (await other('GET', '/phases/on/2026-02-10')).json() as PhasesOnDateResponse;
    expect(others).toMatchObject({ diet: null, training: null });
    expect((await other('GET', '/phases')).json()).toEqual([]);

    // A second diet stretch covering 2026-03-01 is refused, naming the Cut. (The owner's open
    // Strength holds that date too, so the across-settings 201 is the next test's.)
    const clash = await owner('POST', '/phases', { setting: 'diet', phase: 'bulk', startDate: '2026-03-01', endDate: '2026-03-01' });
    expect(clash.statusCode).toBe(409);
    expect((clash.json() as { message: string }).message).toBe('This overlaps the cut stretch from 2026-01-05 to 2026-03-30');
  });

  it('stores calendar dates and no program, and ends an open stretch the day before the next', async () => {
    const cut = await add({ setting: 'diet', phase: 'cut', startDate: '2026-01-05' });
    await add({ setting: 'diet', phase: 'bulk', startDate: '2026-04-01' });
    const stored = await prisma.phaseStretch.findUniqueOrThrow({ where: { id: cut.id } });
    expect(stored).toMatchObject({ userId: USER_OWNER, setting: 'diet', phase: 'cut' });
    expect(stored.startDate.toISOString()).toBe('2026-01-05T00:00:00.000Z');
    expect(stored.endDate?.toISOString()).toBe('2026-03-31T00:00:00.000Z');
    expect(Object.keys(stored)).not.toContain('program');
  });

  it('refuses an overlap within a setting and allows one across settings', async () => {
    await add({ setting: 'diet', phase: 'cut', startDate: '2026-01-05', endDate: '2026-03-31' });
    const clash = await owner('POST', '/phases', { setting: 'diet', phase: 'bulk', startDate: '2026-02-01', endDate: '2026-02-28' });
    expect(clash.statusCode).toBe(409);
    await add({ setting: 'training', phase: 'hypertrophy', startDate: '2026-02-01', endDate: '2026-02-28' });
  });

  it("holds a lock on the user's setting until the write's transaction ends", async () => {
    const tryLock = async (setting: string): Promise<boolean> => {
      const rows = await prisma.$queryRaw<{ locked: boolean }[]>`
        SELECT pg_try_advisory_xact_lock(hashtextextended(${USER_OWNER} || ':' || ${setting}, ${PHASE_STRETCH_LOCK_NAMESPACE})) AS locked`;
      return rows[0]?.locked ?? false;
    };
    await prisma.$transaction(async (tx) => {
      await new PrismaPhaseStretchRepository(tx as PrismaClient, USER_OWNER).lockSetting('diet');
      // Another connection can't take this user's diet lock, but can take their training one.
      expect(await tryLock('diet')).toBe(false);
      expect(await tryLock('training')).toBe(true);
    });
    expect(await tryLock('diet')).toBe(true);
  });

  // The lock above is what makes this hold under real interleaving; in-process requests may run
  // one after the other, so this pins the outcome, not the race.
  it('stores one of two concurrent overlapping adds, and refuses the other', async () => {
    await add({ setting: 'diet', phase: 'cut', startDate: '2026-01-05' });
    const body = { setting: 'diet', phase: 'bulk', startDate: '2026-04-01' };
    const codes = (await Promise.all([owner('POST', '/phases', body), owner('POST', '/phases', body)]))
      .map((r) => r.statusCode)
      .sort();
    expect(codes).toEqual([201, 409]);
    const stored = await prisma.phaseStretch.findMany({ where: { userId: USER_OWNER }, orderBy: { startDate: 'asc' } });
    expect(stored.map((s) => [s.phase, s.endDate === null ? null : s.endDate.toISOString()])).toEqual([
      ['cut', '2026-03-31T00:00:00.000Z'],
      ['bulk', null],
    ]);
  });

  it('refuses a stored phase that breaks the table’s checks', async () => {
    await expect(
      prisma.phaseStretch.create({
        data: { userId: USER_OWNER, setting: 'sleep', phase: 'cut', startDate: new Date('2026-01-05T00:00:00.000Z') },
      }),
    ).rejects.toThrow();
    await expect(
      prisma.phaseStretch.create({
        data: {
          userId: USER_OWNER,
          setting: 'diet',
          phase: 'cut',
          startDate: new Date('2026-01-05T00:00:00.000Z'),
          endDate: new Date('2026-01-04T00:00:00.000Z'),
        },
      }),
    ).rejects.toThrow();
  });

  it("can't change or delete another user's stretch", async () => {
    const cut = await add({ setting: 'diet', phase: 'cut', startDate: '2024-05-10' });
    expect((await other('PATCH', `/phases/${cut.id}`, { phase: 'bulk' })).statusCode).toBe(404);
    expect((await other('DELETE', `/phases/${cut.id}`)).statusCode).toBe(404);
    expect((await prisma.phaseStretch.findUniqueOrThrow({ where: { id: cut.id } })).phase).toBe('cut');
  });

  it('keeps a turned-down focus block suggestion with the stretch, for its owner only (#2478)', async () => {
    const power = await add({ setting: 'training', phase: 'power', startDate: '2026-12-16' });
    expect(power.focusSuggestionDismissed).toBe(false);
    const stored = async () =>
      (await prisma.phaseStretch.findUniqueOrThrow({ where: { id: power.id } })).focusSuggestionDismissed;

    expect((await other('PATCH', `/phases/${power.id}`, { focusSuggestionDismissed: true })).statusCode).toBe(404);
    expect(await stored()).toBe(false);

    expect((await owner('PATCH', `/phases/${power.id}`, { focusSuggestionDismissed: true })).statusCode).toBe(200);
    expect(await stored()).toBe(true);
    expect((await owner('GET', '/phases')).json()).toMatchObject([{ id: power.id, focusSuggestionDismissed: true }]);
    expect((await other('GET', '/phases')).json()).toEqual([]);

    expect((await owner('PATCH', `/phases/${power.id}`, { phase: 'strength' })).statusCode).toBe(200);
    expect(await stored()).toBe(false);
  });
});
