// Real-Postgres E2E for the physique explorer (#2275). `app` boots against the restricted
// lifting_app role, so each request runs through RlsInterceptor and the row-level security of
// user_settings and body_measurement as in production. `appDb` also connects as lifting_app, to
// read user_settings directly with another lifter's id set, which the repositories' own `userId`
// filter can't stand in for. `owner` cleans up, seeds one lifter's row and reads stored rows.
import 'reflect-metadata';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { PrismaClient } from '@prisma/client';
import { DEFAULT_PHYSIQUE_SETTINGS } from '@lifting-logbook/core';
import type { PhysiqueResponse, PhysiqueSettingsResponse } from '@lifting-logbook/types';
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
/** A lifter whose row `beforeAll` stores directly, so the RLS and CHECK tests don't depend on the first test. */
const SEEDED = `${PREFIX}seeded`;
const TODAY = '2026-12-14';
const SEEDED_SETTINGS = { leftRight: { thresholdPercent: 2 } };

describeOrSkip('physique explorer (full app, lifting_app role, #2275)', () => {
  let app: NestFastifyApplication;
  let owner: PrismaClient;
  let appDb: PrismaClient;

  beforeAll(async () => {
    owner = new PrismaClient({ datasources: { db: { url: OWNER_URL } } });
    appDb = new PrismaClient({ datasources: { db: { url: APP_DB_URL } } });
    await deleteUserRows(owner, PREFIX);
    await owner.userSettings.create({
      data: { userId: SEEDED, age: 41, ageSetOn: new Date(`${TODAY}T00:00:00.000Z`), physiqueSettings: SEEDED_SETTINGS },
    });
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
    expect(theirs.json()).toEqual({ age: null, ageSetOn: null, settings: DEFAULT_PHYSIQUE_SETTINGS, maintenanceRange: null });
    const other = await physique(OTHER);
    expect(other.settings).toEqual(DEFAULT_PHYSIQUE_SETTINGS);
    for (const check of Object.values(other.checks)) expect(check.findings).toEqual([]);
    expect(other.areas.every((area) => area.newest === null)).toBe(true);
  });

  it('reads the weigh-in before the change window from Postgres, and finds slow growth with it', async () => {
    const a = lifter(`${PREFIX}change`);
    // Weigh-ins long before, before, inside and after the calf's window of 2026-06-01 to 2026-09-01.
    for (const [date, weight] of [
      ['2025-01-01', 70],
      ['2026-05-20', 80],
      ['2026-08-25', 81],
      ['2026-11-01', 75],
    ] as const) {
      expect((await a.put(date, [{ kind: 'weight', value: weight, unit: 'kg' }])).statusCode).toBe(204);
    }
    await a.put('2026-06-01', [{ kind: 'calf', value: 38, unit: 'cm' }]);
    await a.put('2026-09-01', [{ kind: 'calf', value: 38.2, unit: 'cm' }]);
    expect((await physique(`${PREFIX}change`)).checks.change.findings).toEqual([
      expect.objectContaining({ kind: 'calf', startWeightKg: 80, endWeightKg: 81 }),
    ]);
  });

  it("refuses a lifter's user_settings row to lifting_app under another lifter's id", async () => {
    const read = (userId: string) =>
      appDb.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT set_config('app.current_user_id', ${userId}, true)`;
        return tx.$queryRaw<{ age: number | null; physiqueSettings: unknown }[]>`
          SELECT "age", "physiqueSettings" FROM "user_settings" WHERE "userId" = ${SEEDED}`;
      });
    expect(await read(SEEDED)).toEqual([{ age: 41, physiqueSettings: SEEDED_SETTINGS }]);
    expect(await read(OTHER)).toEqual([]);
  });

  describe('maintenance range (#2874)', () => {
    const RANGER = `${PREFIX}range`;
    const RANGE_OTHER = `${PREFIX}range-other`;
    const rangeOf = async (user: string) =>
      ((await lifter(user).send('GET', '/users/me/settings/physique')).json() as PhysiqueSettingsResponse).maintenanceRange;

    it('stores the range as entered on user_settings, in lb and in kg, and clears all three columns', async () => {
      const a = lifter(RANGER);
      expect((await a.send('PATCH', '/users/me/settings/physique', { maintenanceRange: { bottom: 160, top: 175, unit: 'lbs' } })).statusCode).toBe(
        200,
      );
      expect(await owner.userSettings.findUnique({ where: { userId: RANGER } })).toMatchObject({
        maintenanceRangeBottom: 160,
        maintenanceRangeTop: 175,
        maintenanceRangeUnit: 'lbs',
      });
      await a.send('PATCH', '/users/me/settings/physique', { maintenanceRange: { bottom: 72.575, top: 79.38, unit: 'kg' } });
      expect(await rangeOf(RANGER)).toEqual({ bottom: 72.575, top: 79.38, unit: 'kg' });
      await a.send('PATCH', '/users/me/settings/physique', { maintenanceRange: null });
      expect(await owner.userSettings.findUnique({ where: { userId: RANGER } })).toMatchObject({
        maintenanceRangeBottom: null,
        maintenanceRangeTop: null,
        maintenanceRangeUnit: null,
      });
      expect(await rangeOf(RANGER)).toBeNull();
    });

    it("keeps a lifter's range from another lifter, who neither reads nor changes it", async () => {
      await lifter(RANGER).send('PATCH', '/users/me/settings/physique', { maintenanceRange: { bottom: 160, top: 175, unit: 'lbs' } });
      expect(await rangeOf(RANGE_OTHER)).toBeNull();
      await lifter(RANGE_OTHER).send('PATCH', '/users/me/settings/physique', { maintenanceRange: null });
      expect(await rangeOf(RANGER)).toEqual({ bottom: 160, top: 175, unit: 'lbs' });

      // lifting_app itself, under the other lifter's id, reads no row.
      const read = (userId: string) =>
        appDb.$transaction(async (tx) => {
          await tx.$executeRaw`SELECT set_config('app.current_user_id', ${userId}, true)`;
          return tx.$queryRaw<{ maintenanceRangeTop: number | null }[]>`
            SELECT "maintenanceRangeTop" FROM "user_settings" WHERE "userId" = ${RANGER}`;
        });
      expect(await read(RANGER)).toEqual([{ maintenanceRangeTop: 175 }]);
      expect(await read(RANGE_OTHER)).toEqual([]);
    });

    it('holds the CHECKs: all three columns or none, a weight unit, and the bottom below the top', async () => {
      const update = (data: object) => owner.userSettings.update({ where: { userId: SEEDED }, data });
      await expect(update({ maintenanceRangeBottom: 160 })).rejects.toThrow(/user_settings_maintenanceRange_set_check/);
      await expect(update({ maintenanceRangeBottom: 160, maintenanceRangeTop: 175 })).rejects.toThrow(
        /user_settings_maintenanceRange_set_check/,
      );
      await expect(update({ maintenanceRangeBottom: 160, maintenanceRangeTop: 175, maintenanceRangeUnit: 'st' })).rejects.toThrow(
        /user_settings_maintenanceRangeUnit_check/,
      );
      await expect(update({ maintenanceRangeBottom: 175, maintenanceRangeTop: 160, maintenanceRangeUnit: 'lbs' })).rejects.toThrow(
        /user_settings_maintenanceRange_order_check/,
      );
      await expect(update({ maintenanceRangeBottom: 160, maintenanceRangeTop: 175, maintenanceRangeUnit: 'lbs' })).resolves.toBeTruthy();
      await update({ maintenanceRangeBottom: null, maintenanceRangeTop: null, maintenanceRangeUnit: null });
    });
  });

  it('holds the CHECKs: an age out of range, or without the day it was set, is refused', async () => {
    await expect(owner.userSettings.update({ where: { userId: SEEDED }, data: { age: 12 } })).rejects.toThrow(/user_settings_age_check/);
    await expect(owner.userSettings.update({ where: { userId: SEEDED }, data: { ageSetOn: null } })).rejects.toThrow(
      /user_settings_ageSetOn_check/,
    );
    await expect(
      owner.$executeRaw`UPDATE "user_settings" SET "physiqueSettings" = '[1]'::jsonb WHERE "userId" = ${SEEDED}`,
    ).rejects.toThrow(/user_settings_physiqueSettings_check/);
  });
});
