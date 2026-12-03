import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import multipart from '@fastify/multipart';
import { LIFT_CATALOG } from '@lifting-logbook/core';
import type { CustomLiftResponse, LiftAliasResponse } from '@lifting-logbook/types';
import { AppModule } from '../app.module';
import { VALIDATION_PIPE_OPTIONS } from '../validation-pipe.config';
import { DomainNotFoundFilter } from '../programs/not-found.filter';
import { DomainConflictFilter } from '../programs/conflict.filter';
import { IRepositoryFactory } from '../ports/factory';
import { REPOSITORY_FACTORY } from '../ports/tokens';

/**
 * In-memory E2E for lift aliases (#1574): an import commit's `rememberLifts` saves them, every import
 * that resolves lift names reads them, and Settings lists and removes them.
 */
describe('Lift aliases HTTP (e2e, in-memory adapters, #1574)', () => {
  let app: NestFastifyApplication;
  let userId = '';
  let nextUser = 0;

  beforeAll(async () => {
    app = await NestFactory.create<NestFastifyApplication>(AppModule, new FastifyAdapter(), { logger: false });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- as import.e2e.spec.ts registers it
    await app.register(multipart as any, { limits: { fileSize: 5 * 1024 * 1024, files: 1 } });
    app.useGlobalFilters(new DomainNotFoundFilter(), new DomainConflictFilter());
    app.useGlobalPipes(new ValidationPipe(VALIDATION_PIPE_OPTIONS));
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    userId = `lift-alias-e2e-${++nextUser}`;
  });

  const PROGRAM = 'alias-program';

  const send = (method: 'GET' | 'POST' | 'DELETE', url: string, body?: unknown, user = userId) =>
    app.getHttpAdapter().getInstance().inject({
      method,
      url,
      headers: {
        authorization: `Bearer ${user}`,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { payload: JSON.stringify(body) }),
    });

  const importCsv = (csv: string, query: string, fields: Record<string, string> = {}, user = userId) => {
    const boundary = '----LiftAliasBoundary';
    const payload = [
      ...Object.entries(fields).flatMap(([name, value]) => [
        `--${boundary}`,
        `Content-Disposition: form-data; name="${name}"`,
        '',
        value,
      ]),
      `--${boundary}`,
      'Content-Disposition: form-data; name="file"; filename="upload.csv"',
      'Content-Type: text/csv',
      '',
      csv,
      `--${boundary}--`,
    ].join('\r\n');
    return app.getHttpAdapter().getInstance().inject({
      method: 'POST',
      url: `/programs/${PROGRAM}/import${query}`,
      headers: { 'content-type': `multipart/form-data; boundary=${boundary}`, authorization: `Bearer ${user}` },
      payload,
    });
  };

  const commitLifts = (csv: string, fields: Record<string, string> = {}, user = userId) =>
    importCsv(csv, '?mode=commit&destination=lift-records', fields, user);

  const repos = () => app.get<IRepositoryFactory>(REPOSITORY_FACTORY).forUser({ id: userId });
  const aliases = async (user = userId) => (await send('GET', '/lifts/aliases', undefined, user)).json() as LiftAliasResponse[];

  const liftsCsv = (lift: string) =>
    ['Program,Cycle #,Workout #,Date,Lift,Set #,Weight,Reps,Notes', `5-3-1,1,1,2026-01-01,${lift},1,180,5,`].join('\n');

  // A spelling nothing resolves, mapped at Review to a catalog lift outside DEFAULT_SLOT_MAP.
  const INCLINE = liftsCsv('Incl. Bench');
  const REMEMBER_INCLINE = {
    liftOverrides: JSON.stringify({ '1': 'Incline Bench Press' }),
    rememberLifts: JSON.stringify({ 'Incl. Bench': 'Incline Bench Press' }),
  };

  describe('remembering at commit', () => {
    it('saves the alias, so a second import of the same file needs no mapping and stores the same lift', async () => {
      const first = await commitLifts(INCLINE, REMEMBER_INCLINE);
      expect(first.statusCode).toBe(200);
      expect(first.json()).toMatchObject({ created: 1 });
      expect(await aliases()).toEqual([
        expect.objectContaining({ name: 'Incl. Bench', liftId: 'incline-bench-press', lift: 'Incline Bench Press' }),
      ]);

      const preview = (await importCsv(INCLINE, '?mode=preview&destination=lift-records')).json();
      expect(preview.preview.deltas.filter((d: { status?: string }) => d.status === 'ambiguous')).toEqual([]);

      // No override this time: the alias resolves it, onto the record the first import stored.
      const second = await commitLifts(INCLINE);
      expect(second.statusCode).toBe(200);
      expect(second.json()).toMatchObject({ created: 0, skipped: 1 });
      const stored = await (await repos()).liftRecord.getLiftRecords(PROGRAM, 1);
      expect(stored.map((r) => r.lift)).toEqual(['Incline Bench Press']);
    });

    it('stores a DEFAULT_SLOT_MAP lift and a custom lift the way their own names store', async () => {
      const created = await send('POST', '/lifts/custom', { name: 'Belt Squat', classification: 'accessory' });
      const belt = created.json() as CustomLiftResponse;
      const csv = ['Program,Cycle #,Workout #,Date,Lift,Set #,Weight,Reps,Notes',
        '5-3-1,1,1,2026-01-01,Sqaut,1,180,5,',
        '5-3-1,1,1,2026-01-01,BSq,1,90,10,'].join('\n');
      const res = await commitLifts(csv, {
        liftOverrides: JSON.stringify({ '1': 'Squat', '2': belt.id }),
        rememberLifts: JSON.stringify({ Sqaut: 'Squat', BSq: belt.id }),
      });
      expect(res.statusCode).toBe(200);
      expect((await aliases()).map((a) => [a.name, a.liftId, a.lift])).toEqual([
        ['BSq', belt.id, 'Belt Squat'],
        ['Sqaut', 'back-squat', 'Back Squat'],
      ]);
      const again = await commitLifts(csv);
      expect(again.json()).toMatchObject({ created: 0, skipped: 2 });
      const stored = await (await repos()).liftRecord.getLiftRecords(PROGRAM, 1);
      expect(stored.map((r) => r.lift).sort()).toEqual(['back-squat', belt.id].sort());
    });

    it('saves nothing on a dry run', async () => {
      const res = await importCsv(INCLINE, '?mode=dry-run&destination=lift-records', REMEMBER_INCLINE);
      expect(res.statusCode).toBe(200);
      expect(await aliases()).toEqual([]);
    });

    it('saves nothing when the commit fails', async () => {
      const res = await commitLifts(liftsCsv('Incl. Bench').replace('180', 'heavy'), REMEMBER_INCLINE);
      expect(res.statusCode).toBe(400);
      expect(await aliases()).toEqual([]);
    });

    it('points a remembered spelling at the lift chosen last', async () => {
      await commitLifts(INCLINE, REMEMBER_INCLINE);
      await commitLifts(liftsCsv('Incl. Bench').replace('2026-01-01', '2026-01-08'), {
        liftOverrides: JSON.stringify({ '1': 'Incline Dumbbell Press' }),
        rememberLifts: JSON.stringify({ 'Incl. Bench': 'Incline Dumbbell Press' }),
      });
      expect((await aliases()).map((a) => [a.name, a.liftId])).toEqual([['Incl. Bench', 'incline-db-press']]);
    });
  });

  describe('the names an alias may not take', () => {
    const catalogAlias = LIFT_CATALOG.flatMap((lift) => lift.aliases ?? [])[0] ?? '';

    it.each([
      ['a catalog name', 'Incline Bench Press'],
      ['a catalog id', 'incline-bench-press'],
      ['a catalog alias', catalogAlias],
      ['a slot-map name', 'Bench P.'],
      ['a complex row', 'complex:abc'],
    ])('leaves out %s, which already names a lift, and still commits', async (_kind, name) => {
      expect(name).not.toBe('');
      const res = await commitLifts(INCLINE, {
        liftOverrides: JSON.stringify({ '1': 'Incline Bench Press' }),
        rememberLifts: JSON.stringify({ [name]: 'Deadlift' }),
      });
      expect(res.statusCode).toBe(200);
      expect(await aliases()).toEqual([]);
    });

    it("leaves out one of the lifter's custom lift names", async () => {
      await send('POST', '/lifts/custom', { name: 'Belt Squat', classification: 'accessory' });
      await commitLifts(INCLINE, {
        liftOverrides: JSON.stringify({ '1': 'Incline Bench Press' }),
        rememberLifts: JSON.stringify({ 'Belt Squat': 'Deadlift' }),
      });
      expect(await aliases()).toEqual([]);
    });

    it('refuses a deleted custom lift, writing nothing', async () => {
      const belt = (await send('POST', '/lifts/custom', { name: 'Belt Squat', classification: 'accessory' })).json() as CustomLiftResponse;
      expect((await send('DELETE', `/lifts/custom/${belt.id}`)).statusCode).toBe(204);
      const res = await commitLifts(INCLINE, {
        liftOverrides: JSON.stringify({ '1': 'Incline Bench Press' }),
        rememberLifts: JSON.stringify({ 'Incl. Bench': belt.id }),
      });
      expect(res.statusCode).toBe(400);
      expect(res.json().message).toBe(`'${belt.id}' is not a lift`);
      expect(await aliases()).toEqual([]);
      expect(await (await repos()).liftRecord.getLiftRecords(PROGRAM, 1)).toEqual([]);
    });

    it('refuses a field that is not an object of names to lifts', async () => {
      const res = await commitLifts(INCLINE, { ...REMEMBER_INCLINE, rememberLifts: JSON.stringify(['Incl. Bench']) });
      expect(res.statusCode).toBe(400);
    });
  });

  describe('the other imports that resolve lift names', () => {
    beforeEach(async () => {
      await commitLifts(INCLINE, REMEMBER_INCLINE);
    });

    it('resolves a training max named by an alias', async () => {
      const res = await importCsv(['Date Updated,Lift,Weight', '12/29/2025,Incl. Bench,182.5'].join('\n'),
        '?mode=commit&destination=training-maxes');
      expect(res.statusCode).toBe(200);
      const maxes = await (await repos()).trainingMax.getTrainingMaxes(PROGRAM);
      expect(maxes.map((m) => m.lift)).toContain('Incline Bench Press');
      expect(maxes.map((m) => m.lift)).not.toContain('Incl. Bench');
    });

    it('resolves a strength goal named by an alias', async () => {
      const csv = ['Weight,175,,,', 'Start Date,10/24/2022,,,', "Today's Date,6/9/2026,,,",
        'Lift,Current TM,Intermediate,Advanced,Elite', 'Incl. Bench,185,210,262.5,315'].join('\n');
      const res = await importCsv(csv, '?mode=commit&destination=strength-goals');
      expect(res.statusCode).toBe(200);
      const goals = await (await repos()).strengthGoal.getGoals(PROGRAM);
      expect(goals.map((g) => g.lift)).toEqual(['Incline Bench Press']);
    });

    it("doesn't resolve another lifter's alias", async () => {
      const res = await commitLifts(INCLINE, {}, `${userId}-other`);
      expect(res.statusCode).toBe(400);
    });
  });

  describe('Settings', () => {
    it('removes an alias, leaving rows already imported as they were', async () => {
      await commitLifts(INCLINE, REMEMBER_INCLINE);
      const [alias] = await aliases();
      expect(alias).toBeDefined();

      expect((await send('DELETE', `/lifts/aliases/${alias?.id}`, undefined, `${userId}-other`)).statusCode).toBe(404);
      expect((await send('DELETE', `/lifts/aliases/${alias?.id}`)).statusCode).toBe(204);
      expect(await aliases()).toEqual([]);
      expect((await send('DELETE', `/lifts/aliases/${alias?.id}`)).statusCode).toBe(404);

      const stored = await (await repos()).liftRecord.getLiftRecords(PROGRAM, 1);
      expect(stored.map((r) => r.lift)).toEqual(['Incline Bench Press']);
      // The spelling needs mapping again.
      expect((await commitLifts(INCLINE)).statusCode).toBe(400);
    });

    it("lists only the lifter's own aliases, and none whose custom lift was deleted", async () => {
      const belt = (await send('POST', '/lifts/custom', { name: 'Belt Squat', classification: 'accessory' })).json() as CustomLiftResponse;
      await commitLifts(liftsCsv('BSq'), {
        liftOverrides: JSON.stringify({ '1': belt.id }),
        rememberLifts: JSON.stringify({ BSq: belt.id }),
      });
      expect((await aliases()).map((a) => a.name)).toEqual(['BSq']);
      expect(await aliases(`${userId}-other`)).toEqual([]);

      expect((await send('DELETE', `/lifts/custom/${belt.id}`)).statusCode).toBe(204);
      expect(await aliases()).toEqual([]);
    });
  });
});
