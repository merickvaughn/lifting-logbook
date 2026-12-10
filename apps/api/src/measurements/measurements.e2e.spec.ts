import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { createTestApp } from '../testing/create-test-app';
import { measurementClient } from '../testing/measurement-client';

// The routes on the in-memory adapters (#1865): what doesn't need Postgres. The store's behaviour
// under row-level security is measurements.db.e2e.spec.ts.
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
  const newLifter = () => measurementClient(app, `measurements-e2e-${++lifters}`);

  const D1 = '2026-11-02';

  it('records values, keeps the ones a request leaves out, and keeps them to their lifter', async () => {
    const a = newLifter();
    await a.put(D1, [{ kind: 'weight', value: 180, unit: 'lbs' }]);
    expect((await a.put(D1, [{ kind: 'chest', value: 41, unit: 'in' }])).statusCode).toBe(204);
    expect(await a.list()).toEqual([
      [D1, 'chest', 'none', 41, 'in'],
      [D1, 'weight', 'none', 180, 'lbs'],
    ]);
    expect(await newLifter().list()).toEqual([]);
  });

  it('leaves out the kind a read excludes, and refuses one that is not a measurement (#1928)', async () => {
    const a = newLifter();
    await a.put(D1, [
      { kind: 'weight', value: 180, unit: 'lbs' },
      { kind: 'chest', value: 41, unit: 'in' },
    ]);
    expect(await a.list('?excludeKind=weight')).toEqual([[D1, 'chest', 'none', 41, 'in']]);
    expect((await a.send('GET', '/measurements?excludeKind=wingspan')).statusCode).toBe(400);
  });

  it('keeps one form per limb, and deletes one side', async () => {
    const a = newLifter();
    await a.put(D1, [{ kind: 'thigh', value: 24, unit: 'in' }]);
    await a.put(D1, [
      { kind: 'thigh', side: 'left', value: 24, unit: 'in' },
      { kind: 'thigh', side: 'right', value: 24.5, unit: 'in' },
    ]);
    expect((await a.send('DELETE', `/measurements/${D1}/thigh?side=left`)).statusCode).toBe(204);
    expect(await a.list()).toEqual([[D1, 'thigh', 'right', 24.5, 'in']]);
  });

  it('refuses a value outside its bounds, in the wrong unit, or of the wrong shape, and stores nothing', async () => {
    const a = newLifter();
    expect((await a.put(D1, [{ kind: 'chest', value: 400, unit: 'in' }])).statusCode).toBe(400);
    expect((await a.put(D1, [{ kind: 'body_fat', value: 14, unit: 'cm' }])).statusCode).toBe(400);
    expect((await a.send('PUT', `/measurements/${D1}`, { values: 'chest' })).statusCode).toBe(400);
    expect(await a.list()).toEqual([]);
  });

  it('logs the count and kinds it recorded and deleted, never a value', async () => {
    const log = jest.spyOn(Logger.prototype, 'log');
    try {
      const a = newLifter();
      await a.put(D1, [
        { kind: 'neck', value: 15.37, unit: 'in' },
        { kind: 'calf', side: 'left', value: 15.83, unit: 'in' },
      ]);
      await a.send('DELETE', `/measurements/${D1}/neck`);
      const lines = log.mock.calls.map((call) => JSON.stringify(call));
      expect(log).toHaveBeenCalledWith({ count: 2, kinds: ['calf', 'neck'] }, 'Body measurements recorded');
      expect(log).toHaveBeenCalledWith({ count: 1, kinds: ['neck'] }, 'Body measurement deleted');
      for (const line of lines) expect(line).not.toMatch(/15\.37|15\.83/);
    } finally {
      log.mockRestore();
    }
  });
});
