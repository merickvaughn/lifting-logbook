// Real-Postgres E2E for a lifter's equipment (#2287). As in timer-settings.db.e2e.spec.ts, `app`
// boots against the restricted lifting_app role, so each request runs through RlsInterceptor and
// user_settings' row-level security as in production; `prisma` is the owner connection, used only
// to clean up, to read the stored row and to check the column's constraint.
import 'reflect-metadata';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { PrismaClient } from '@prisma/client';
import { createTestApp } from '../testing/create-test-app';

const DB_E2E_HOOK_TIMEOUT_MS = 30_000;

const USER_OWNER = 'db-e2e-equipment';
const USER_OTHER = 'db-e2e-equipment-other';
const USERS = [USER_OWNER, USER_OTHER];

const APP_ROLE_URL = process.env.LIFTING_TC_DATABASE_URL;
const OWNER_DATABASE_URL = process.env.LIFTING_TC_OWNER_DATABASE_URL;
const describeOrSkip = APP_ROLE_URL && OWNER_DATABASE_URL ? describe : describe.skip;
const OWNER_URL = OWNER_DATABASE_URL ?? '';

describeOrSkip('Equipment HTTP (e2e, PrismaRepositoryFactory)', () => {
  let app: NestFastifyApplication;
  let prisma: PrismaClient;

  const as = (user: string) => ({
    get: async () =>
      (
        await app
          .getHttpAdapter()
          .getInstance()
          .inject({ method: 'GET', url: '/equipment', headers: { authorization: `Bearer ${user}` } })
      ).json(),
    put: (equipment: string[] | null) =>
      app
        .getHttpAdapter()
        .getInstance()
        .inject({
          method: 'PUT',
          url: '/equipment',
          headers: { 'content-type': 'application/json', authorization: `Bearer ${user}` },
          payload: JSON.stringify({ equipment }),
        }),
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

  it("saves each lifter's own list, and neither sees or changes the other's", async () => {
    expect(await owner.get()).toEqual({ equipment: null });

    expect((await owner.put(['rack', 'barbell'])).statusCode).toBe(200);
    expect(await owner.get()).toEqual({ equipment: ['barbell', 'rack'] });
    expect(await other.get()).toEqual({ equipment: null });

    expect((await other.put(['bands'])).statusCode).toBe(200);
    expect(await owner.get()).toEqual({ equipment: ['barbell', 'rack'] });
    expect(await other.get()).toEqual({ equipment: ['bands'] });
  });

  it('keeps a saved empty list apart from no saved list, and leaves the other settings alone', async () => {
    await prisma.userSettings.update({ where: { userId: USER_OWNER }, data: { unit: 'kg' } });

    await owner.put([]);
    expect(await owner.get()).toEqual({ equipment: [] });

    await owner.put(null);
    expect(await owner.get()).toEqual({ equipment: null });
    // SQL NULL, not a JSON null, which the column's check would refuse.
    expect(
      await prisma.$queryRaw`SELECT "equipment" IS NULL AS cleared, "unit" FROM "user_settings" WHERE "userId" = ${USER_OWNER}`,
    ).toEqual([{ cleared: true, unit: 'kg' }]);
  });

  it('the database refuses a list that is not a JSON array', async () => {
    await expect(
      prisma.$executeRaw`UPDATE "user_settings" SET "equipment" = '{"barbell": true}'::jsonb WHERE "userId" = ${USER_OWNER}`,
    ).rejects.toThrow(/user_settings_equipment_check/);
  });
});
