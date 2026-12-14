// Real-Postgres E2E for the physique explorer (#2275). `app` boots against the restricted
// lifting_app role, so each request runs through RlsInterceptor and the row-level security of
// user_settings and body_measurement as in production. `appDb` also connects as lifting_app, to
// read user_settings directly with another lifter's id set, which the repositories' own `userId`
// filter can't stand in for. `owner` only cleans up and reads the stored row.
import 'reflect-metadata';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { PrismaClient } from '@prisma/client';
import { DEFAULT_PHYSIQUE_SETTINGS } from '@lifting-logbook/core';
import type { PhysiqueResponse } from '@lifting-logbook/types';
import { createTestApp } from '../testing/create-test-app';
import { deleteUserRows } from '../testing/db-cleanup';
import { measurementClient } from '../testing/measurement-client';

const APP_ROLE_URL = process.env.LIFTING_TC_DATABASE_URL;
const OWNER_TC_URL = process.env.LIFTING_TC_OWNER_DATABASE_URL;
const describeOrSkip = APP_ROLE_URL && OWNER_TC_URL ? describe : describe.skip;
// Only read inside the guarded describe block, where both are set.
const OWNER_URL = OWNER_TC_URL ?? '';
const APP_DB_URL = APP_ROLE_URL ?? '';

// See #567: full-suite Windows runs can push a seeding hook past Jest's 5s default.
const DB_E2E_HOOK_TIMEOUT_MS = 30_000;

/** This suite's users. Other db e2e specs use other `db-e2e-` prefixes. */
const PREFIX = 'db-e2e-physique-';
const OWNER = `${PREFIX}owner`;
const OTHER = `${PREFIX}other`;
const TODAY = '2026-12-14';

describeOrSkip('physique explorer (full app, lifting_app role, #2275)', () => {
  let app: NestFastifyApplication;
  let owner: PrismaClient;
  let appDb: PrismaClient;

  beforeAll(async () => {
    owner = new PrismaClient({ datasources: { db: { url: OWNER_URL } } });
    appDb = new PrismaClient({ datasources: { db: { url: APP_DB_URL } } });
    await deleteUserRows(owner, PREFIX);
    process.env.DATABASE_URL = APP_DB_URL;
    app = await createTestApp();
  }, DB_E2E_HOOK_TIMEOUT_MS);

  afterAll(async () => {
    await app?.close();
    await deleteUserRows(owner, PREFIX);
    await appDb.$disconnect();
    await owner.$disconnect();
  }, DB_E2E_HOOK_TIMEOUT_MS);

  const lifter = (user: string) => measurementClient(app, user);
  const physique = async (user: string) => {
    const res = await lifter(user).send('GET', `/physique?today=${TODAY}`);
    expect(res.statusCode).toBe(200);
    return res.json() as PhysiqueResponse;
  };

  it("stores the age and settings on user_settings, and another lifter reads none of them or the owner's findings", async () => {
    const a = lifter(OWNER);
    const saved = await a.send('PATCH', `/users/me/settings/physique?today=${TODAY}`, {
      age: 41,
      settings: { leftRight: { thresholdPercent: 2 } },
    });
    expect(saved.statusCode).toBe(200);
    expect(
      (
        await a.put('2026-12-01', [
          { kind: 'upper_arm', side: 'left', value: 38, unit: 'cm' },
          { kind: 'upper_arm', side: 'right', value: 40, unit: 'cm' },
        ])
      ).statusCode,
    ).toBe(204);

    const row = await owner.userSettings.findUnique({ where: { userId: OWNER } });
    expect(row).toMatchObject({ age: 41, physiqueSettings: { leftRight: { thresholdPercent: 2 } } });
    expect(row?.ageSetOn?.toISOString().slice(0, 10)).toBe(TODAY);

    const mine = await physique(OWNER);
    expect(mine.settings.leftRight.thresholdPercent).toBe(2);
    expect(mine.checks.leftRight.findings).toHaveLength(1);

    // The other lifter: no age, the defaults, and no finding or figure from the owner's data.
    const theirs = await lifter(OTHER).send('GET', '/users/me/settings/physique');
    expect(theirs.json()).toEqual({ age: null, ageSetOn: null, settings: DEFAULT_PHYSIQUE_SETTINGS });
    const other = await physique(OTHER);
    expect(other.settings).toEqual(DEFAULT_PHYSIQUE_SETTINGS);
    for (const check of Object.values(other.checks)) expect(check.findings).toEqual([]);
    expect(other.areas.every((area) => area.newest === null)).toBe(true);
  });

  it("refuses the owner's user_settings row to lifting_app under another lifter's id", async () => {
    const read = (userId: string) =>
      appDb.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT set_config('app.current_user_id', ${userId}, true)`;
        return tx.$queryRaw<{ age: number | null; physiqueSettings: unknown }[]>`
          SELECT "age", "physiqueSettings" FROM "user_settings" WHERE "userId" = ${OWNER}`;
      });
    expect(await read(OWNER)).toEqual([{ age: 41, physiqueSettings: { leftRight: { thresholdPercent: 2 } } }]);
    expect(await read(OTHER)).toEqual([]);
  });

  it('holds the CHECKs: an age out of range, or without the day it was set, is refused', async () => {
    await expect(owner.userSettings.update({ where: { userId: OWNER }, data: { age: 12 } })).rejects.toThrow(/user_settings_age_check/);
    await expect(owner.userSettings.update({ where: { userId: OWNER }, data: { ageSetOn: null } })).rejects.toThrow(
      /user_settings_ageSetOn_check/,
    );
    await expect(
      owner.$executeRaw`UPDATE "user_settings" SET "physiqueSettings" = '[1]'::jsonb WHERE "userId" = ${OWNER}`,
    ).rejects.toThrow(/user_settings_physiqueSettings_check/);
  });
});
