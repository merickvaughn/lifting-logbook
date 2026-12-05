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
  // A new lifter per call, so each test starts from an empty store and passes on its own.
  let lifters = 0;
  const newLifter = () => as(`bw-e2e-lifter-${++lifters}`);
  const dates = (res: { json: () => unknown }) => (res.json() as { date: string }[]).map((e) => e.date);

  describe('weigh-ins belong to the lifter, one per date', () => {
    it('GET /body-weight/latest is 404 before anything is recorded', async () => {
      expect((await newLifter()('GET', '/body-weight/latest')).statusCode).toBe(404);
    });

    it('records a date, then replaces it when the same date is recorded again', async () => {
      const alice = newLifter();
      expect((await alice('PUT', '/body-weight/2026-03-02', { weight: 180, unit: 'lbs' })).statusCode).toBe(204);
      expect((await alice('PUT', '/body-weight/2026-03-02', { weight: 181.2, unit: 'lbs' })).statusCode).toBe(204);
      const list = await alice('GET', '/body-weight');
      expect(list.statusCode).toBe(200);
      expect(list.json()).toEqual([{ date: '2026-03-02', weight: 181.2, unit: 'lbs' }]);
    });

    it('another lifter sees none of them', async () => {
      const alice = newLifter();
      const bob = newLifter();
      await alice('PUT', '/body-weight/2026-03-02', { weight: 180, unit: 'lbs' });
      expect((await bob('GET', '/body-weight')).json()).toEqual([]);
      expect((await bob('GET', '/body-weight/latest')).statusCode).toBe(404);
    });

    it('latest means the latest date, not the last one recorded', async () => {
      const alice = newLifter();
      await alice('PUT', '/body-weight/2026-03-02', { weight: 181.2, unit: 'lbs' });
      await alice('PUT', '/body-weight/2026-03-01', { weight: 179, unit: 'lbs' });
      expect((await alice('GET', '/body-weight/latest')).json()).toEqual({ date: '2026-03-02', weight: 181.2, unit: 'lbs' });
    });

    it('lists in date order, limited to from..to', async () => {
      const alice = newLifter();
      await alice('PUT', '/body-weight/2026-03-05', { weight: 82, unit: 'kg' });
      await alice('PUT', '/body-weight/2026-03-01', { weight: 179, unit: 'lbs' });
      await alice('PUT', '/body-weight/2026-03-02', { weight: 181.2, unit: 'lbs' });
      expect(dates(await alice('GET', '/body-weight'))).toEqual(['2026-03-01', '2026-03-02', '2026-03-05']);
      expect((await alice('GET', '/body-weight?from=2026-03-02&to=2026-03-04')).json()).toEqual([
        { date: '2026-03-02', weight: 181.2, unit: 'lbs' },
      ]);
    });

    it('deletes a date, and a second delete is 404', async () => {
      const alice = newLifter();
      await alice('PUT', '/body-weight/2026-03-01', { weight: 179, unit: 'lbs' });
      await alice('PUT', '/body-weight/2026-03-05', { weight: 82, unit: 'kg' });
      expect((await alice('DELETE', '/body-weight/2026-03-05')).statusCode).toBe(204);
      expect(dates(await alice('GET', '/body-weight'))).toEqual(['2026-03-01']);
      expect((await alice('DELETE', '/body-weight/2026-03-05')).statusCode).toBe(404);
    });

    it('a lifter cannot delete another lifter\'s weigh-in', async () => {
      const alice = newLifter();
      const bob = newLifter();
      await alice('PUT', '/body-weight/2026-03-02', { weight: 180, unit: 'lbs' });
      expect((await bob('DELETE', '/body-weight/2026-03-02')).statusCode).toBe(404);
      expect(dates(await alice('GET', '/body-weight'))).toEqual(['2026-03-02']);
    });
  });

  describe('the program routes are gone', () => {
    it('POST /programs/rpt/body-weight is 404', async () => {
      const res = await newLifter()('POST', '/programs/rpt/body-weight', { date: '2026-03-02', weight: 180, unit: 'lbs' });
      expect(res.statusCode).toBe(404);
    });

    it('GET /programs/rpt/body-weight/latest is 404', async () => {
      expect((await newLifter()('GET', '/programs/rpt/body-weight/latest')).statusCode).toBe(404);
    });
  });

  // Request validation (#897, moved from programs.e2e.spec.ts): nothing invalid is stored.
  describe('PUT /body-weight/:date validation', () => {
    // Each case checks its own lifter stored nothing.
    const putRejected = async (date: string, body: Record<string, unknown> = {}) => {
      const user = newLifter();
      const res = await user('PUT', `/body-weight/${date}`, { weight: 185, unit: 'lbs', ...body });
      expect(res.statusCode).toBe(400);
      expect((await user('GET', '/body-weight')).json()).toEqual([]);
    };

    it.each([
      ['a non-date', 'not-a-date'],
      ['a date-time', '2026-05-01T10:30:00Z'],
      ['a nonexistent calendar date', '2026-02-30'],
      ['a basic-format date', '20260501'],
      // It would be `latest` for every reader until someone deleted it.
      ['a date more than a day past the server’s', '2099-01-01'],
    ])('rejects %s in the path with 400', async (_label, date) => {
      await putRejected(encodeURIComponent(date));
    });

    it.each([
      ['a non-numeric weight', { weight: 'heavy' }],
      ['a negative weight', { weight: -5 }],
      ['a zero weight', { weight: 0 }],
      ['an unrecognized unit', { unit: 'stone' }],
      ['a date in the body', { date: '2026-05-01' }],
      ['an unrecognized extra field', { hacked: true }],
    ])('rejects %s with 400', async (_label, body) => {
      await putRejected('2026-05-01', body);
    });

    it('rejects a from that is not an ISO date with 400', async () => {
      expect((await newLifter()('GET', '/body-weight?from=May')).statusCode).toBe(400);
    });
  });
});
