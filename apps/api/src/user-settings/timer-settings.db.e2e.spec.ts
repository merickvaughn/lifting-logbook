// Real-Postgres E2E for the rest timer's settings (#962). As in focus.db.e2e.spec.ts, `app` boots
// against the restricted lifting_app role, so each request runs through RlsInterceptor and
// user_settings' row-level security as in production; `prisma` is the owner connection, used only
// to clean up and to read the stored row.
import 'reflect-metadata';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { PrismaClient } from '@prisma/client';
import { createTestApp } from '../testing/create-test-app';

const DB_E2E_HOOK_TIMEOUT_MS = 30_000;

const USER_OWNER = 'db-e2e-timer-settings';
const USER_OTHER = 'db-e2e-timer-settings-other';
const USERS = [USER_OWNER, USER_OTHER];

const APP_ROLE_URL = process.env.LIFTING_TC_DATABASE_URL;
const OWNER_DATABASE_URL = process.env.LIFTING_TC_OWNER_DATABASE_URL;
const describeOrSkip = APP_ROLE_URL && OWNER_DATABASE_URL ? describe : describe.skip;
const OWNER_URL = OWNER_DATABASE_URL ?? '';

describeOrSkip('Timer settings HTTP (e2e, PrismaRepositoryFactory)', () => {
  let app: NestFastifyApplication;
  let prisma: PrismaClient;

  const as = (user: string) => (method: 'GET' | 'PUT', url: string, body?: unknown) =>
    app.getHttpAdapter().getInstance().inject({
      method,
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
    process.env.DATABASE_URL = APP_ROLE_URL;
    prisma = new PrismaClient({ datasources: { db: { url: OWNER_URL } } });
    await prisma.userSettings.deleteMany({ where: { userId: { in: USERS } } });
    app = await createTestApp();
  }, DB_E2E_HOOK_TIMEOUT_MS);

  afterAll(async () => {
    await app?.close();
    await prisma.userSettings.deleteMany({ where: { userId: { in: USERS } } }).catch(() => undefined);
    await prisma?.$disconnect();
  }, DB_E2E_HOOK_TIMEOUT_MS);

  it('stores the normalized settings on user_settings and shows them to no one else', async () => {
    expect((await owner('GET', '/users/me/settings/timer')).json()).toEqual({ settings: null });

    const res = await owner('PUT', '/users/me/settings/timer', {
      settings: { preset: 'Heavy day', overrides: { Squat: { restWork: 360 } } },
    });
    expect(res.statusCode).toBe(200);

    const row = await prisma.userSettings.findUnique({ where: { userId: USER_OWNER } });
    expect(row?.timerSettings).toMatchObject({ preset: 'Heavy day', overrides: { Squat: { restWork: 360 } } });
    expect((await owner('GET', '/users/me/settings/timer')).json().settings).toEqual(res.json().settings);
    expect((await other('GET', '/users/me/settings/timer')).json()).toEqual({ settings: null });
  });

  it('leaves the rest of the settings row alone', async () => {
    await prisma.userSettings.update({ where: { userId: USER_OWNER }, data: { unit: 'kg' } });
    await owner('PUT', '/users/me/settings/timer', { settings: { preset: 'Standard' } });
    expect((await owner('GET', '/users/me/settings')).json().unit).toBe('kg');
  });
});
