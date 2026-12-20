import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { createTestApp } from '../testing/create-test-app';
import type { BodyFatHistoryResponse, BodyMeasurementResponse, BodyMeasurementValue } from '@lifting-logbook/types';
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

  it('records a skinfold in mm only, and no length kind in mm (#2272)', async () => {
    const a = newLifter();
    expect((await a.put(D1, [{ kind: 'skinfold_triceps', value: 12.5, unit: 'mm' }])).statusCode).toBe(204);
    expect((await a.put(D1, [{ kind: 'skinfold_chest', value: 0.5, unit: 'in' }])).statusCode).toBe(400);
    expect((await a.put(D1, [{ kind: 'chest', value: 1000, unit: 'mm' }])).statusCode).toBe(400);
    expect((await a.put(D1, [{ kind: 'mid_thigh', side: 'left', value: 22, unit: 'in' }])).statusCode).toBe(204);
    expect(await a.list()).toEqual([
      [D1, 'mid_thigh', 'left', 22, 'in'],
      [D1, 'skinfold_triceps', 'none', 12.5, 'mm'],
    ]);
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

  describe('body-fat methods (#2071)', () => {
    const bodyFat = async (a: ReturnType<typeof newLifter>) => {
      const res = await a.send('GET', '/measurements');
      expect(res.statusCode).toBe(200);
      return (res.json() as BodyMeasurementResponse[])
        .filter((m) => m.kind === 'body_fat')
        .map(({ date, value, method }) => [date, method, value]);
    };
    const history = async (a: ReturnType<typeof newLifter>, query = '') => {
      const res = await a.send('GET', `/measurements/body-fat${query}`);
      expect(res.statusCode).toBe(200);
      return res.json() as BodyFatHistoryResponse;
    };
    const tape: BodyMeasurementValue[] = [
      { kind: 'height', value: 70, unit: 'in' },
      { kind: 'neck', value: 15, unit: 'in' },
      { kind: 'natural_waist', value: 34, unit: 'in' },
    ];

    it('keeps two methods on one date, and replaces only the reading of the same method', async () => {
      const a = newLifter();
      await a.put(D1, [
        { kind: 'body_fat', value: 14, unit: '%', method: 'dexa' },
        { kind: 'body_fat', value: 16, unit: '%', method: 'calipers' },
      ]);
      expect((await a.put(D1, [{ kind: 'body_fat', value: 15, unit: '%', method: 'dexa' }])).statusCode).toBe(204);
      expect(await bodyFat(a)).toEqual([
        [D1, 'calipers', 16],
        [D1, 'dexa', 15],
      ]);
    });

    it('stores a reading sent with no method as not_recorded, beside the methods', async () => {
      const a = newLifter();
      await a.put(D1, [{ kind: 'body_fat', value: 14, unit: '%', method: 'dexa' }]);
      await a.put(D1, [{ kind: 'body_fat', value: 17, unit: '%' }]);
      expect(await bodyFat(a)).toEqual([
        [D1, 'dexa', 14],
        [D1, 'not_recorded', 17],
      ]);
    });

    it('refuses a calculated method, a method on another kind and an unknown method, storing nothing', async () => {
      const a = newLifter();
      expect((await a.put(D1, [{ kind: 'body_fat', value: 14, unit: '%', method: 'us_navy' }])).statusCode).toBe(400);
      expect((await a.put(D1, [{ kind: 'chest', value: 40, unit: 'in', method: 'dexa' }])).statusCode).toBe(400);
      expect(
        (await a.send('PUT', `/measurements/${D1}`, { values: [{ kind: 'body_fat', value: 14, unit: '%', method: 'guess' }] }))
          .statusCode,
      ).toBe(400);
      expect(await a.list()).toEqual([]);
    });

    it('deletes one method, defaulting to not_recorded, and refuses a method elsewhere', async () => {
      const a = newLifter();
      await a.put(D1, [
        { kind: 'body_fat', value: 14, unit: '%', method: 'dexa' },
        { kind: 'body_fat', value: 17, unit: '%' },
        { kind: 'chest', value: 40, unit: 'in' },
      ]);
      expect((await a.send('DELETE', `/measurements/${D1}/body_fat`)).statusCode).toBe(204);
      expect((await a.send('DELETE', `/measurements/${D1}/body_fat?method=calipers`)).statusCode).toBe(404);
      expect((await a.send('DELETE', `/measurements/${D1}/body_fat?method=us_navy`)).statusCode).toBe(400);
      const jacksonPollock = await a.send('DELETE', `/measurements/${D1}/body_fat?method=jackson_pollock_7`);
      expect(jacksonPollock.statusCode).toBe(400);
      expect(jacksonPollock.json().message).toBe('jackson_pollock_7 is calculated by the app, not recorded');
      expect((await a.send('DELETE', `/measurements/${D1}/chest?method=dexa`)).statusCode).toBe(400);
      expect(await bodyFat(a)).toEqual([[D1, 'dexa', 14]]);
      expect((await a.send('DELETE', `/measurements/${D1}/body_fat?method=dexa`)).statusCode).toBe(204);
      expect(await bodyFat(a)).toEqual([]);
    });

    it('returns one method at a time, the newest by default, and calculates nothing while the formula is blank', async () => {
      const a = newLifter();
      await a.put('2026-11-01', [{ kind: 'body_fat', value: 14, unit: '%', method: 'dexa' }]);
      await a.put(D1, [...tape, { kind: 'body_fat', value: 16, unit: '%', method: 'calipers' }]);
      expect(await history(a)).toEqual({
        formula: null,
        methods: ['calipers', 'dexa'],
        method: 'calipers',
        readings: [{ date: D1, method: 'calipers', percent: 16, calculated: false }],
      });
      expect((await history(a, '?method=dexa')).readings).toEqual([
        { date: '2026-11-01', method: 'dexa', percent: 14, calculated: false },
      ]);
      expect((await a.send('GET', '/measurements/body-fat?method=guess')).statusCode).toBe(400);
    });

    it('adds the calculated methods once a formula is chosen, without storing them', async () => {
      const a = newLifter();
      await a.put(D1, tape);
      await a.send('PATCH', '/users/me/settings', { bodyFatFormula: 'male' });
      const navy = await history(a, '?method=us_navy');
      expect(navy.formula).toBe('male');
      expect(navy.methods).toEqual(['us_navy', 'relative_fat_mass']);
      expect(navy.readings).toHaveLength(1);
      expect(navy.readings[0]).toMatchObject({ date: D1, method: 'us_navy', calculated: true });
      expect(navy.readings[0]?.percent).toBeCloseTo(17.513, 3);
      expect(await bodyFat(a)).toEqual([]);
      await a.send('PATCH', '/users/me/settings', { bodyFatFormula: null });
      expect((await history(a)).methods).toEqual([]);
    });
  });
});
