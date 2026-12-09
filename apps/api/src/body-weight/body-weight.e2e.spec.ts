import 'reflect-metadata';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { createTestApp } from '../testing/create-test-app';
import { LiftRecord, parseIsoDate } from '@lifting-logbook/core';
import { BodyWeightNoteCandidate } from '@lifting-logbook/types';
import { IRepositoryFactory } from '../ports/factory';
import { REPOSITORY_FACTORY } from '../ports/tokens';

describe('Body weight HTTP (e2e, in-memory adapters, #1627)', () => {
  let app: NestFastifyApplication;

  beforeAll(async () => {
    app = await createTestApp();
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
      // The catalog's weight bounds, as PUT /measurements applies them (#1865): 20-1000 lb.
      ['a weight below the catalog bound', { weight: 12 }],
      ['a weight above the catalog bound', { weight: 1500 }],
      ['a kg weight above the catalog bound once converted', { weight: 500, unit: 'kg' }],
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

  describe('weigh-ins found in notes (#1630)', () => {
    let scanned = 0;
    const scanLifter = async () => {
      const id = `bw-e2e-scan-${++scanned}`;
      const repos = await app
        .get<IRepositoryFactory>(REPOSITORY_FACTORY)
        .forUser({ id, email: `${id}@example.com`, provider: 'dev' });
      return { request: as(id), repos };
    };
    const record = (date: string, lift: string, notes: string, setNum = 1): LiftRecord => ({
      program: 'Imported',
      macrocycleNum: 1,
      workoutNum: 1,
      date: parseIsoDate(date),
      lift,
      setNum,
      weight: 200,
      reps: 8,
      notes,
    });

    it('lists candidates without saving, saves them in one request, then finds nothing new', async () => {
      const { request, repos } = await scanLifter();
      await repos.liftRecord.appendLiftRecords('Imported', [
        record('2025-12-18', 'Chin-up', '178.6'),
        record('2025-12-18', 'Dip', '178.6'),
        record('2025-12-09', 'Chin-up', '182.1, felt strong'),
        record('2025-12-09', 'Chin-up', 'a grinder', 2),
        record('2025-12-01', 'Squat', '175'),
      ]);
      await request('PUT', '/body-weight/2025-12-01', { weight: 80, unit: 'kg' });

      const scan = await request('GET', '/body-weight/note-candidates');
      expect(scan.statusCode).toBe(200);
      const candidates = scan.json() as BodyWeightNoteCandidate[];
      expect(candidates).toEqual([
        { date: '2025-12-09', weight: 182.1, unit: 'lbs', sources: [{ lift: 'Chin-up', note: '182.1, felt strong' }], conflict: false },
        {
          date: '2025-12-18',
          weight: 178.6,
          unit: 'lbs',
          sources: [
            { lift: 'Chin-up', note: '178.6' },
            { lift: 'Dip', note: '178.6' },
          ],
          conflict: false,
        },
      ]);
      // The scan saved nothing.
      expect(dates(await request('GET', '/body-weight'))).toEqual(['2025-12-01']);

      const entries = candidates.map(({ date, weight, unit }) => ({ date, weight, unit }));
      expect((await request('POST', '/body-weight/batch', { entries })).statusCode).toBe(204);
      expect((await request('GET', '/body-weight')).json()).toEqual([
        { date: '2025-12-01', weight: 80, unit: 'kg' },
        { date: '2025-12-09', weight: 182.1, unit: 'lbs' },
        { date: '2025-12-18', weight: 178.6, unit: 'lbs' },
      ]);

      // Every candidate is now recorded, so a second scan has nothing new to add.
      const again = (await request('GET', '/body-weight/note-candidates')).json() as BodyWeightNoteCandidate[];
      expect(again).toHaveLength(2);
      expect(again.every((c) => c.recorded !== undefined)).toBe(true);
    });

    it('reads the notes in the preferred unit', async () => {
      const { request, repos } = await scanLifter();
      await repos.userSettings.upsertSettings({ unit: 'kg' });
      await repos.liftRecord.appendLiftRecords('Imported', [record('2025-12-18', 'Dip', '81.2'), record('2025-12-19', 'Dip', '300')]);

      expect((await request('GET', '/body-weight/note-candidates')).json()).toMatchObject([
        { date: '2025-12-18', weight: 81.2, unit: 'kg' },
      ]);
    });

    it('rejects a batch with a date twice, or a bad entry, and saves none of it', async () => {
      const { request } = await scanLifter();
      const twice = await request('POST', '/body-weight/batch', {
        entries: [
          { date: '2025-12-18', weight: 178.6, unit: 'lbs' },
          { date: '2025-12-18', weight: 179, unit: 'lbs' },
        ],
      });
      expect(twice.statusCode).toBe(400);
      const bad = await request('POST', '/body-weight/batch', {
        entries: [
          { date: '2025-12-17', weight: 178.6, unit: 'lbs' },
          { date: '2025-12-18', weight: -1, unit: 'lbs' },
        ],
      });
      expect(bad.statusCode).toBe(400);
      const outOfBounds = await request('POST', '/body-weight/batch', {
        entries: [
          { date: '2025-12-17', weight: 178.6, unit: 'lbs' },
          { date: '2025-12-18', weight: 1500, unit: 'lbs' },
        ],
      });
      expect(outOfBounds.statusCode).toBe(400);
      expect(outOfBounds.json().message).toMatch(/entries\[1\]: Weight of 1500 lbs is outside its range/);
      expect((await request('POST', '/body-weight/batch', { entries: ['178.6'] })).statusCode).toBe(400);
      expect((await request('GET', '/body-weight')).json()).toEqual([]);
    });
  });
});
