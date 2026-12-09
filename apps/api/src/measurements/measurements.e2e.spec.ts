import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import type { BodyMeasurementResponse, BodyMeasurementValue } from '@lifting-logbook/types';
import { createTestApp } from '../testing/create-test-app';

// The routes on the in-memory adapters (#1865). measurements.db.e2e.spec.ts runs the same
// behaviour against Postgres under row-level security.
describe('Body measurements HTTP (e2e, in-memory adapters, #1865)', () => {
  let app: NestFastifyApplication;

  beforeAll(async () => {
    app = await createTestApp();
  });

  afterAll(async () => {
    await app.close();
  });

  // A new lifter per test, so each starts from an empty store and passes on its own.
  let lifters = 0;
  const newLifter = () => {
    const user = `measurements-e2e-${++lifters}`;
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
    const list = async (query = '') =>
      ((await send('GET', `/measurements${query}`)).json() as BodyMeasurementResponse[]).map(({ date, kind, side, value }) => [
        date,
        kind,
        side,
        value,
      ]);
    return { send, put, list };
  };

  const D1 = '2026-11-02';

  it('records values, keeps the ones a request leaves out, and keeps them to their lifter', async () => {
    const a = newLifter();
    await a.put(D1, [{ kind: 'weight', value: 180, unit: 'lbs' }]);
    expect((await a.put(D1, [{ kind: 'chest', value: 41, unit: 'in' }])).statusCode).toBe(204);
    expect(await a.list()).toEqual([
      [D1, 'chest', 'none', 41],
      [D1, 'weight', 'none', 180],
    ]);
    expect(await newLifter().list()).toEqual([]);
  });

  it('keeps one form per limb, and deletes one side', async () => {
    const a = newLifter();
    await a.put(D1, [{ kind: 'thigh', value: 24, unit: 'in' }]);
    await a.put(D1, [
      { kind: 'thigh', side: 'left', value: 24, unit: 'in' },
      { kind: 'thigh', side: 'right', value: 24.5, unit: 'in' },
    ]);
    expect((await a.send('DELETE', `/measurements/${D1}/thigh?side=left`)).statusCode).toBe(204);
    expect(await a.list()).toEqual([[D1, 'thigh', 'right', 24.5]]);
  });

  it('refuses a value outside its bounds or in the wrong unit, and stores nothing', async () => {
    const a = newLifter();
    expect((await a.put(D1, [{ kind: 'chest', value: 400, unit: 'in' }])).statusCode).toBe(400);
    expect((await a.put(D1, [{ kind: 'body_fat', value: 14, unit: 'cm' }])).statusCode).toBe(400);
    expect((await a.send('PUT', `/measurements/${D1}`, { values: 'chest' })).statusCode).toBe(400);
    expect(await a.list()).toEqual([]);
  });

  it('a weigh-in recorded as a measurement is the one GET /body-weight returns', async () => {
    const a = newLifter();
    await a.put(D1, [{ kind: 'weight', value: 82.5, unit: 'kg' }]);
    expect((await a.send('GET', '/body-weight')).json()).toEqual([{ date: D1, weight: 82.5, unit: 'kg' }]);
  });

  it('logs the count and kinds it recorded, never a value', async () => {
    const log = jest.spyOn(Logger.prototype, 'log');
    try {
      await newLifter().put(D1, [
        { kind: 'neck', value: 15.37, unit: 'in' },
        { kind: 'calf', side: 'left', value: 15.83, unit: 'in' },
      ]);
      const lines = log.mock.calls.map((call) => call.map(String).join(' '));
      expect(lines).toContain('Recorded 2 measurement value(s): calf, neck');
      for (const line of lines) expect(line).not.toMatch(/15\.37|15\.83/);
    } finally {
      log.mockRestore();
    }
  });
});
