import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import { AppModule } from '../app.module';
import { VALIDATION_PIPE_OPTIONS } from '../validation-pipe.config';
import { DomainConflictFilter } from '../programs/conflict.filter';
import { DomainNotFoundFilter } from '../programs/not-found.filter';

describe('Body weight HTTP (e2e, in-memory adapters, #1627)', () => {
  let app: NestFastifyApplication;

  beforeAll(async () => {
    app = await NestFactory.create<NestFastifyApplication>(AppModule, new FastifyAdapter(), { logger: false });
    app.useGlobalFilters(new DomainNotFoundFilter(), new DomainConflictFilter());
    app.useGlobalPipes(new ValidationPipe(VALIDATION_PIPE_OPTIONS));
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });

  afterAll(async () => {
    await app.close();
  });

  // Each describe block acts as its own user, so the in-memory store starts empty.
  const as = (user: string) => {
    const headers = { authorization: `Bearer ${user}` };
    return (method: 'GET' | 'PUT' | 'POST' | 'DELETE', url: string, body?: unknown) =>
      app.inject({
        method,
        url,
        headers: body === undefined ? headers : { 'content-type': 'application/json', ...headers },
        ...(body === undefined ? {} : { payload: JSON.stringify(body) }),
      });
  };

  describe('weigh-ins belong to the lifter, one per date', () => {
    const alice = as('bw-e2e-alice');
    const bob = as('bw-e2e-bob');

    it('GET /body-weight/latest is 404 before anything is recorded', async () => {
      expect((await alice('GET', '/body-weight/latest')).statusCode).toBe(404);
    });

    it('records a date, then replaces it when the same date is recorded again', async () => {
      expect((await alice('PUT', '/body-weight/2026-03-02', { weight: 180, unit: 'lbs' })).statusCode).toBe(204);
      expect((await alice('PUT', '/body-weight/2026-03-02', { weight: 181.2, unit: 'lbs' })).statusCode).toBe(204);
      const list = await alice('GET', '/body-weight');
      expect(list.statusCode).toBe(200);
      expect(list.json()).toEqual([{ date: '2026-03-02', weight: 181.2, unit: 'lbs' }]);
    });

    it('another lifter sees none of them', async () => {
      expect((await bob('GET', '/body-weight')).json()).toEqual([]);
      expect((await bob('GET', '/body-weight/latest')).statusCode).toBe(404);
    });

    it('latest means the latest date, not the last one recorded', async () => {
      await alice('PUT', '/body-weight/2026-03-01', { weight: 179, unit: 'lbs' });
      expect((await alice('GET', '/body-weight/latest')).json()).toEqual({ date: '2026-03-02', weight: 181.2, unit: 'lbs' });
    });

    it('lists in date order, limited to from..to', async () => {
      await alice('PUT', '/body-weight/2026-03-05', { weight: 82, unit: 'kg' });
      expect((await alice('GET', '/body-weight')).json().map((e: { date: string }) => e.date)).toEqual([
        '2026-03-01',
        '2026-03-02',
        '2026-03-05',
      ]);
      expect((await alice('GET', '/body-weight?from=2026-03-02&to=2026-03-04')).json()).toEqual([
        { date: '2026-03-02', weight: 181.2, unit: 'lbs' },
      ]);
    });

    it('deletes a date, and a second delete is 404', async () => {
      expect((await alice('DELETE', '/body-weight/2026-03-05')).statusCode).toBe(204);
      expect((await alice('GET', '/body-weight')).json().map((e: { date: string }) => e.date)).toEqual([
        '2026-03-01',
        '2026-03-02',
      ]);
      expect((await alice('DELETE', '/body-weight/2026-03-05')).statusCode).toBe(404);
    });

    it('a lifter cannot delete another lifter\'s weigh-in', async () => {
      expect((await bob('DELETE', '/body-weight/2026-03-02')).statusCode).toBe(404);
      expect((await alice('GET', '/body-weight')).json()).toHaveLength(2);
    });
  });

  describe('the program routes are gone', () => {
    const user = as('bw-e2e-program-routes');

    it('POST /programs/rpt/body-weight is 404', async () => {
      const res = await user('POST', '/programs/rpt/body-weight', { date: '2026-03-02', weight: 180, unit: 'lbs' });
      expect(res.statusCode).toBe(404);
    });

    it('GET /programs/rpt/body-weight/latest is 404', async () => {
      expect((await user('GET', '/programs/rpt/body-weight/latest')).statusCode).toBe(404);
    });
  });

  // Request validation (#897, moved from programs.e2e.spec.ts): nothing invalid is stored.
  describe('PUT /body-weight/:date validation', () => {
    const user = as('bw-e2e-validation');
    const put = (date: string, body: Record<string, unknown> = {}) =>
      user('PUT', `/body-weight/${date}`, { weight: 185, unit: 'lbs', ...body });

    it.each([
      ['a non-date', 'not-a-date'],
      ['a date-time', '2026-05-01T10:30:00Z'],
      ['a nonexistent calendar date', '2026-02-30'],
      ['a basic-format date', '20260501'],
    ])('rejects %s in the path with 400', async (_label, date) => {
      expect((await put(encodeURIComponent(date))).statusCode).toBe(400);
    });

    it.each([
      ['a non-numeric weight', { weight: 'heavy' }],
      ['a negative weight', { weight: -5 }],
      ['a zero weight', { weight: 0 }],
      ['an unrecognized unit', { unit: 'stone' }],
      ['a date in the body', { date: '2026-05-01' }],
      ['an unrecognized extra field', { hacked: true }],
    ])('rejects %s with 400', async (_label, body) => {
      expect((await put('2026-05-01', body)).statusCode).toBe(400);
    });

    it('rejects a from that is not an ISO date with 400', async () => {
      expect((await user('GET', '/body-weight?from=May')).statusCode).toBe(400);
    });

    it('stored nothing from the rejected requests', async () => {
      expect((await user('GET', '/body-weight')).json()).toEqual([]);
    });
  });
});
