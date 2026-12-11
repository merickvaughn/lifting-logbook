// Real-Postgres E2E suite for body measurements (#1865): the routes against body_measurement,
// one value per date, kind and side, under row-level security.
//
// Postgres comes from jest.global-setup.js, which exposes LIFTING_TC_DATABASE_URL (the restricted
// lifting_app role) and LIFTING_TC_OWNER_DATABASE_URL (the owner). Every request runs as
// lifting_app, so a second lifter's empty read is the policy at work; the owner only cleans up and
// reads the stored rows. Logging and request shapes are measurements.e2e.spec.ts.
import 'reflect-metadata';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { PrismaClient } from '@prisma/client';
import { isCalculatedBodyFatMethod } from '@lifting-logbook/core';
import type { BodyMeasurementResponse, BodyMeasurementValue } from '@lifting-logbook/types';
import { BODY_FAT_METHODS } from '@lifting-logbook/types/values';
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
const PREFIX = 'db-e2e-measurements-';

describeOrSkip('body measurements (full app, lifting_app role, #1865)', () => {
  let app: NestFastifyApplication;
  let owner: PrismaClient;

  beforeAll(async () => {
    owner = new PrismaClient({ datasources: { db: { url: OWNER_URL } } });
    await deleteUserRows(owner, PREFIX);
    process.env.DATABASE_URL = APP_DB_URL;
    app = await createTestApp();
  }, DB_E2E_HOOK_TIMEOUT_MS);

  afterAll(async () => {
    await app?.close();
    await deleteUserRows(owner, PREFIX);
    await owner.$disconnect();
  }, DB_E2E_HOOK_TIMEOUT_MS);

  // A new lifter per test, so each starts from an empty store and passes on its own.
  let lifters = 0;
  const newLifter = () => measurementClient(app, `${PREFIX}${++lifters}`);

  const D1 = '2026-11-02';
  const D2 = '2026-11-09';

  it("records a date's values and reads them back in date order; another lifter reads nothing", async () => {
    const a = newLifter();
    expect((await a.put(D2, [{ kind: 'chest', value: 41, unit: 'in' }])).statusCode).toBe(204);
    expect(
      (
        await a.put(D1, [
          { kind: 'weight', value: 180, unit: 'lbs' },
          { kind: 'body_fat', value: 14.5, unit: '%' },
        ])
      ).statusCode,
    ).toBe(204);
    expect(await a.list()).toEqual([
      [D1, 'body_fat', 'none', 14.5, '%'],
      [D1, 'weight', 'none', 180, 'lbs'],
      [D2, 'chest', 'none', 41, 'in'],
    ]);
    expect(await a.list(`?from=${D2}`)).toEqual([[D2, 'chest', 'none', 41, 'in']]);
    expect(await a.list('?kind=weight')).toEqual([[D1, 'weight', 'none', 180, 'lbs']]);
    expect(await a.list('?excludeKind=weight')).toEqual([
      [D1, 'body_fat', 'none', 14.5, '%'],
      [D2, 'chest', 'none', 41, 'in'],
    ]);
    expect(await newLifter().list()).toEqual([]);
  });

  it('replaces a value recorded again for its date, kind and side', async () => {
    const a = newLifter();
    await a.put(D1, [{ kind: 'chest', value: 41, unit: 'in' }]);
    await a.put(D1, [{ kind: 'chest', value: 105, unit: 'cm' }]);
    expect(await a.list()).toEqual([[D1, 'chest', 'none', 105, 'cm']]);
  });

  it('keeps the values a request leaves out', async () => {
    const a = newLifter();
    await a.put(D1, [
      { kind: 'weight', value: 180, unit: 'lbs' },
      { kind: 'upper_arm', value: 15, unit: 'in' },
    ]);
    await a.put(D1, [{ kind: 'chest', value: 41, unit: 'in' }]);
    expect(await a.list()).toEqual([
      [D1, 'chest', 'none', 41, 'in'],
      [D1, 'upper_arm', 'none', 15, 'in'],
      [D1, 'weight', 'none', 180, 'lbs'],
    ]);
  });

  it('records a limb left and right, and keeps one form per date', async () => {
    const a = newLifter();
    await a.put(D1, [{ kind: 'upper_arm', value: 15, unit: 'in' }]);
    await a.put(D1, [
      { kind: 'upper_arm', side: 'left', value: 15, unit: 'in' },
      { kind: 'upper_arm', side: 'right', value: 15.25, unit: 'in' },
    ]);
    expect(await a.list()).toEqual([
      [D1, 'upper_arm', 'left', 15, 'in'],
      [D1, 'upper_arm', 'right', 15.25, 'in'],
    ]);
    await a.put(D1, [{ kind: 'upper_arm', value: 15.5, unit: 'in' }]);
    expect(await a.list()).toEqual([[D1, 'upper_arm', 'none', 15.5, 'in']]);

    const both = await a.put(D2, [
      { kind: 'upper_arm', value: 15, unit: 'in' },
      { kind: 'upper_arm', side: 'left', value: 15, unit: 'in' },
    ]);
    expect(both.statusCode).toBe(400);
    expect(await a.list(`?from=${D2}`)).toEqual([]);
  });

  it('deletes one value and leaves the rest', async () => {
    const a = newLifter();
    await a.put(D1, [
      { kind: 'upper_arm', side: 'left', value: 15, unit: 'in' },
      { kind: 'upper_arm', side: 'right', value: 15.25, unit: 'in' },
      { kind: 'chest', value: 41, unit: 'in' },
    ]);
    expect((await a.send('DELETE', `/measurements/${D1}/upper_arm?side=left`)).statusCode).toBe(204);
    expect(await a.list()).toEqual([
      [D1, 'chest', 'none', 41, 'in'],
      [D1, 'upper_arm', 'right', 15.25, 'in'],
    ]);
    expect((await a.send('DELETE', `/measurements/${D1}/upper_arm?side=left`)).statusCode).toBe(404);
    expect((await a.send('DELETE', `/measurements/${D1}/upper_arm?side=middle`)).statusCode).toBe(400);
    expect((await a.send('DELETE', `/measurements/${D1}/wingspan`)).statusCode).toBe(400);
  });

  it.each<[string, BodyMeasurementValue]>([
    ['a chest of 400 in', { kind: 'chest', value: 400, unit: 'in' }],
    ['a chest in kg', { kind: 'chest', value: 40, unit: 'kg' }],
    ['a body fat in cm', { kind: 'body_fat', value: 14, unit: 'cm' }],
    ['an unknown kind', { kind: 'wingspan', value: 70, unit: 'in' }],
    ['a side on a kind that is not a limb', { kind: 'chest', side: 'left', value: 40, unit: 'in' }],
  ])('refuses %s with a 400 and stores nothing', async (_name, value) => {
    const a = newLifter();
    expect((await a.put(D1, [{ kind: 'weight', value: 180, unit: 'lbs' }, value])).statusCode).toBe(400);
    expect(await a.list()).toEqual([]);
  });

  it('a weigh-in recorded as a measurement is the one GET /body-weight returns', async () => {
    const a = newLifter();
    await a.put(D1, [{ kind: 'weight', value: 82.5, unit: 'kg' }]);
    const res = await a.send('GET', '/body-weight');
    expect(res.json()).toEqual([{ date: D1, weight: 82.5, unit: 'kg' }]);
  });

  // Without the advisory lock, each request's delete misses the other's uncommitted row and both
  // forms survive; the race needs both in flight at once, hence several dates.
  it('keeps one form per limb when a value and a side are written at the same time', async () => {
    const a = newLifter();
    const days = Array.from({ length: 8 }, (_, i) => `2026-10-${String(i + 1).padStart(2, '0')}`);
    await Promise.all(
      days.flatMap((day) => [
        a.put(day, [{ kind: 'forearm', value: 12, unit: 'in' }]),
        a.put(day, [{ kind: 'forearm', side: 'left', value: 12.5, unit: 'in' }]),
      ]),
    );
    const rows = await owner.bodyMeasurement.findMany({ where: { userId: a.user, kind: 'forearm' } });
    for (const day of days) {
      const sides = rows.filter((row) => row.date.toISOString().startsWith(day)).map((row) => row.side);
      expect(sides.length === 1 && (sides[0] === 'none' || sides[0] === 'left')).toBe(true);
    }
  });

  it('keeps a body-fat reading per method, replaces only its own method, and keeps them to their lifter (#2071)', async () => {
    const a = newLifter();
    await a.put(D1, [
      { kind: 'body_fat', value: 14, unit: '%', method: 'dexa' },
      { kind: 'body_fat', value: 16, unit: '%', method: 'calipers' },
      { kind: 'body_fat', value: 17, unit: '%' },
    ]);
    await a.put(D1, [{ kind: 'body_fat', value: 15, unit: '%', method: 'dexa' }]);
    const rows = await owner.bodyMeasurement.findMany({ where: { userId: a.user }, orderBy: { method: 'asc' } });
    expect(rows.map(({ method, value }) => [method, value])).toEqual([
      ['calipers', 16],
      ['dexa', 15],
      ['not_recorded', 17],
    ]);
    // The list's order is the repository's, so it doesn't depend on how Postgres returns ties.
    const listed = (await a.send('GET', '/measurements')).json() as BodyMeasurementResponse[];
    expect(listed.filter((m) => m.kind === 'body_fat').map((m) => m.method)).toEqual(['calipers', 'dexa', 'not_recorded']);
    expect((await a.send('DELETE', `/measurements/${D1}/body_fat?method=calipers`)).statusCode).toBe(204);

    const b = newLifter();
    const history = await b.send('GET', '/measurements/body-fat');
    expect(history.json()).toEqual({ formula: null, methods: [], method: null, readings: [] });
    expect((await b.send('DELETE', `/measurements/${D1}/body_fat?method=dexa`)).statusCode).toBe(404);
    expect((await a.send('GET', '/measurements/body-fat?method=dexa')).json().readings).toEqual([
      { date: D1, method: 'dexa', percent: 15, calculated: false },
    ]);
  });

  it('stores a reading of every method the API accepts, so a new method fails here without its migration (#2071)', async () => {
    const a = newLifter();
    const recordable = BODY_FAT_METHODS.filter((m) => !isCalculatedBodyFatMethod(m));
    const stored = await a.put(
      D1,
      recordable.map((method) => ({ kind: 'body_fat', value: 20, unit: '%', method })),
    );
    expect(stored.statusCode).toBe(204);
    const rows = await owner.bodyMeasurement.findMany({ where: { userId: a.user, kind: 'body_fat' } });
    expect(rows.map((row) => row.method).sort()).toEqual([...recordable].sort());
  });

  it('calculates from the stored tape measurements once the stored formula is set (#2071)', async () => {
    const a = newLifter();
    await a.put(D1, [
      { kind: 'height', value: 70, unit: 'in' },
      { kind: 'natural_waist', value: 35, unit: 'in' },
    ]);
    expect((await a.send('PATCH', '/users/me/settings', { bodyFatFormula: 'male' })).statusCode).toBe(200);
    const res = (await a.send('GET', '/measurements/body-fat')).json();
    expect(res).toMatchObject({ formula: 'male', methods: ['relative_fat_mass'], method: 'relative_fat_mass' });
    expect(res.readings[0].percent).toBeCloseTo(24, 10);
    // Another lifter neither sees the formula nor changes it by setting their own.
    const b = newLifter();
    expect((await b.send('GET', '/measurements/body-fat')).json()).toEqual({ formula: null, methods: [], method: null, readings: [] });
    await b.send('PATCH', '/users/me/settings', { bodyFatFormula: 'female' });
    expect((await a.send('GET', '/measurements/body-fat')).json().formula).toBe('male');
    const settings = await owner.userSettings.findMany({ where: { userId: { in: [a.user, b.user] } }, orderBy: { bodyFatFormula: 'asc' } });
    expect(settings.map((s) => [s.userId, s.bodyFatFormula])).toEqual([
      [b.user, 'female'],
      [a.user, 'male'],
    ]);
  });

  it('stores each value as one body_measurement row for the lifter', async () => {
    const a = newLifter();
    await a.put(D1, [{ kind: 'hips', value: 40, unit: 'in' }]);
    const rows = await owner.bodyMeasurement.findMany({ where: { userId: a.user } });
    expect(rows.map(({ kind, side, value, unit }) => ({ kind, side, value, unit }))).toEqual([
      { kind: 'hips', side: 'none', value: 40, unit: 'in' },
    ]);
  });
});
