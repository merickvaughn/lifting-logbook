// Real-Postgres E2E suite for body measurements (#1865): the routes against body_measurement,
// one value per date, kind and side, under row-level security.
//
// Postgres comes from jest.global-setup.js, which exposes LIFTING_TC_DATABASE_URL (the restricted
// lifting_app role) and LIFTING_TC_OWNER_DATABASE_URL (the owner). Every request runs as
// lifting_app, so a second lifter's empty read is the policy at work; the owner only cleans up and
// reads the stored rows.
import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { PrismaClient } from '@prisma/client';
import type { BodyMeasurementResponse, BodyMeasurementValue } from '@lifting-logbook/types';
import { createTestApp } from '../testing/create-test-app';
import { deleteUserRows } from '../testing/db-cleanup';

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
  const newLifter = () => {
    const user = `${PREFIX}${++lifters}`;
    const send = (method: 'GET' | 'PUT' | 'DELETE', url: string, body?: unknown) =>
      app.inject({
        method,
        url,
        headers: {
          authorization: `Bearer ${user}`,
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        ...(body === undefined ? {} : { payload: JSON.stringify(body) }),
      });
    const put = (date: string, values: BodyMeasurementValue[]) => send('PUT', `/measurements/${date}`, { values });
    const list = async (query = '') => {
      const res = await send('GET', `/measurements${query}`);
      expect(res.statusCode).toBe(200);
      return (res.json() as BodyMeasurementResponse[]).map(({ date, kind, side, value, unit }) => [date, kind, side, value, unit]);
    };
    return { user, send, put, list };
  };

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

  it('logs the count and kinds it recorded, never a value', async () => {
    const log = jest.spyOn(Logger.prototype, 'log');
    try {
      const a = newLifter();
      await a.put(D1, [
        { kind: 'chest', value: 41.37, unit: 'in' },
        { kind: 'upper_arm', side: 'left', value: 15.83, unit: 'in' },
      ]);
      const lines = log.mock.calls.map((call) => call.map(String).join(' '));
      expect(lines).toContain('Recorded 2 measurement value(s): chest, upper_arm');
      for (const line of lines) expect(line).not.toMatch(/41\.37|15\.83/);
    } finally {
      log.mockRestore();
    }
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
