// Real-Postgres E2E suite for an import through the Assign step (#1254): the criteria that need a
// real transaction, a real advisory lock or real row counts.
//
// Postgres comes from jest.global-setup.js, which exposes LIFTING_TC_DATABASE_URL (the
// restricted lifting_app role) and LIFTING_TC_OWNER_DATABASE_URL (the owner). Seeding, cleanup
// and the row counts use the owner; every request runs as lifting_app.
import 'reflect-metadata';
import { freemem, totalmem } from 'node:os';
import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import { Prisma, PrismaClient } from '@prisma/client';
import multipart from '@fastify/multipart';
import { MACROCYCLE_ID_HEADER, NON_CYCLE_PROGRAM, type ImportAssignResponse, type ImportBreakdown } from '@lifting-logbook/types';
import { LiftRecord, buildLiftRecordsPreImage, liftRecordNaturalKey } from '@lifting-logbook/core';
import { AppModule } from '../app.module';
import { PrismaImportBatchRepository } from '../adapters/prisma/import-batch.repository';
import { PrismaLiftRecordRepository } from '../adapters/prisma/lift-record.repository';
import { PrismaMacrocycleRepository } from '../adapters/prisma/macrocycle.repository';
import { injectPage } from '../testing/macrocycle-id';
import { VALIDATION_PIPE_OPTIONS } from '../validation-pipe.config';
import { DomainConflictFilter } from './conflict.filter';
import { DomainNotFoundFilter } from './not-found.filter';

const APP_ROLE_URL = process.env.LIFTING_TC_DATABASE_URL;
const OWNER_TC_URL = process.env.LIFTING_TC_OWNER_DATABASE_URL;
const describeOrSkip = APP_ROLE_URL && OWNER_TC_URL ? describe : describe.skip;
// Only read inside the guarded describe block, where both are set.
const OWNER_URL = OWNER_TC_URL ?? '';
const APP_DB_URL = APP_ROLE_URL ?? '';

// See #567: full-suite Windows runs can push a seeding hook past Jest's 5s default.
const DB_E2E_HOOK_TIMEOUT_MS = 30_000;
// The row-limit test seeds 20,000 rows before a commit that may take up to the 30-second import transaction.
const ROW_LIMIT_TEST_TIMEOUT_MS = 120_000;

const USER_RACE = 'import-breakdown-db-race';
const USER_MACROCYCLE_FAILS = 'import-breakdown-db-macrocycle-fails';
const USER_BATCH_FAILS = 'import-breakdown-db-batch-fails';
const USER_GROUP_FAILS = 'import-breakdown-db-group-fails';
const USER_ROW_LIMIT = 'import-breakdown-db-row-limit';
const USER_GROWN = 'import-breakdown-db-grown';
const USER_LIST_A = 'import-breakdown-db-list-a';
const USER_LIST_B = 'import-breakdown-db-list-b';
const USER_CONTINUE = 'import-breakdown-db-continue';
const USER_CONTINUE_EMPTY = 'import-breakdown-db-continue-empty';
const USERS = [
  USER_CONTINUE,
  USER_CONTINUE_EMPTY,
  USER_RACE,
  USER_MACROCYCLE_FAILS,
  USER_BATCH_FAILS,
  USER_GROUP_FAILS,
  USER_ROW_LIMIT,
  USER_GROWN,
  USER_LIST_A,
  USER_LIST_B,
];
// Other import routes allow 30 s (IMPORT_TX_TIMEOUT_MS); this one allows 60 s
// (IMPORT_REPLACE_TX_TIMEOUT_MS), but an import that replaces nothing, like the row-limit commit
// and its undo, should still finish inside 30 s. Source (#1518): 183 CI runs of this test from
// 2026-11-25 to 2026-11-29 (30 main pushes, 40 merge-queue runs, 113 PR runs) took 1.8-3.5 s to
// commit and 2.0-4.0 s to undo, medians 2.7 s and 2.9 s, with no climb since the test landed. One
// PR run, with no code change behind it, took 18.7 s to undo while its commit took 2.9 s. 30 s
// leaves 11.3 s (1.6x) over that slowest known-good run, is about 10x the median, and still fails
// at half the route's 60 s transaction timeout.
const ROW_LIMIT_BUDGET_MS = 30_000;
// On win32 the timing is logged, not asserted (#1397). With no code change, local Windows runs took
// 3.3-3.9 s alone, 9.8 s idle, 15.45 s under CPU load and 37.2 s with 2.7 GB of 15.3 GB memory free.
// A bound that catches what CI's catches would sit below those, and one above them adds nothing:
// past the route's 60 s transaction timeout the request fails, and the status check catches that.
// Free memory is logged with the timing as data for any later memory-keyed bound.
const ASSERT_ROW_LIMIT_BUDGET = process.platform !== 'win32';

function expectWithinRowLimitBudget(what: string, ms: number): void {
  if (ASSERT_ROW_LIMIT_BUDGET) {
    expect(ms).toBeLessThan(ROW_LIMIT_BUDGET_MS);
    return;
  }
  const freeGb = (freemem() / 1024 ** 3).toFixed(1);
  const totalGb = (totalmem() / 1024 ** 3).toFixed(1);
  const verdict = ms < ROW_LIMIT_BUDGET_MS ? 'within' : 'OVER';
  console.log(`[#1397] ${what}: ${ms} ms, ${verdict} the ${ROW_LIMIT_BUDGET_MS} ms CI budget (not asserted on win32; ${freeGb} of ${totalGb} GB free)`);
}

async function cleanup(owner: PrismaClient): Promise<void> {
  const where = { userId: { in: USERS } };
  await owner.liftRecord.deleteMany({ where });
  await owner.macrocycle.deleteMany({ where });
  await owner.importBatch.deleteMany({ where });
  await owner.trainingMax.deleteMany({ where });
  await owner.macrocycleDashboard.deleteMany({ where });
  // A continued run (#1180) also writes these.
  await owner.macrocycleScheduledWorkout.deleteMany({ where });
  await owner.userSettings.deleteMany({ where });
}

const DAY_MS = 86_400_000;
const ymd = (date: Date) => date.toISOString().slice(0, 10);
const dayFrom = (start: string, n: number) => ymd(new Date(new Date(`${start}T00:00:00Z`).getTime() + n * DAY_MS));

const LIFTS = ['Bench Press', 'Squat', 'Deadlift', 'Overhead Press'];
const LIFT_IDS = ['bench-press', 'back-squat', 'deadlift', 'overhead-press'];

/** A lift-records CSV with no number columns: `days` sessions from `start`, each of `sets` sets of every lift. */
function historyCsv(start: string, days: number, sets: number): { csv: string; dates: string[] } {
  const dates = Array.from({ length: days }, (_, i) => dayFrom(start, i));
  const lines = dates.flatMap((date) =>
    LIFTS.flatMap((lift) => Array.from({ length: sets }, (_, s) => `${date},${lift},${s + 1},100,5,`)),
  );
  return { csv: ['Date,Lift,Set #,Weight,Reps,Notes', ...lines].join('\n'), dates };
}

const oneStretch = (dates: string[], program = 'rpt'): ImportBreakdown => ({
  stretches: [{ program, dates, status: 'completed', statusChosen: false }],
  excludedDates: [],
  nonCycleDates: [],
});

describeOrSkip('import breakdown (#1254, e2e, lifting_app role)', () => {
  let app: NestFastifyApplication;
  let owner: PrismaClient;
  const FLAG = 'IMPORT_ASSIGN_ENABLED';
  const savedFlag = process.env[FLAG];

  beforeAll(async () => {
    owner = new PrismaClient({ datasources: { db: { url: OWNER_URL } } });
    await cleanup(owner);
    process.env.DATABASE_URL = APP_DB_URL;
    process.env[FLAG] = 'true';
    app = await NestFactory.create<NestFastifyApplication>(AppModule, new FastifyAdapter(), { logger: false });
    await app.register(multipart as never, { limits: { fileSize: 5 * 1024 * 1024, files: 1 } });
    app.useGlobalFilters(new DomainNotFoundFilter(), new DomainConflictFilter());
    app.useGlobalPipes(new ValidationPipe(VALIDATION_PIPE_OPTIONS));
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  }, DB_E2E_HOOK_TIMEOUT_MS);

  afterAll(async () => {
    await cleanup(owner).catch(() => undefined);
    await app?.close().catch(() => undefined);
    await owner?.$disconnect().catch(() => undefined);
    if (savedFlag === undefined) delete process.env[FLAG];
    else process.env[FLAG] = savedFlag;
  }, DB_E2E_HOOK_TIMEOUT_MS);

  afterEach(() => {
    jest.restoreAllMocks();
  });

  const commit = (user: string, csv: string, breakdown: ImportBreakdown) => {
    const boundary = '----BreakdownDbBoundary';
    return app.getHttpAdapter().getInstance().inject({
      method: 'POST',
      url: '/programs/rpt/import?mode=commit&destination=lift-records',
      headers: { 'content-type': `multipart/form-data; boundary=${boundary}`, authorization: `Bearer ${user}` },
      payload: [
        `--${boundary}`,
        'Content-Disposition: form-data; name="breakdown"',
        '',
        JSON.stringify(breakdown),
        `--${boundary}`,
        'Content-Disposition: form-data; name="file"; filename="upload.csv"',
        'Content-Type: text/csv',
        '',
        csv,
        `--${boundary}--`,
      ].join('\r\n'),
    });
  };

  const written = async (user: string) => ({
    sets: await owner.liftRecord.count({ where: { userId: user } }),
    macrocycles: await owner.macrocycle.count({ where: { userId: user } }),
    batches: await owner.importBatch.count({ where: { userId: user } }),
  });

  it('lets one of two concurrent commits of a file write, and gives the other a 409', async () => {
    const { csv, dates } = historyCsv('2024-01-01', 3, 1);
    // Hold the first writer inside its transaction long enough for the second to reach the lock.
    const append = PrismaLiftRecordRepository.prototype.appendLiftRecords;
    let calls = 0;
    jest.spyOn(PrismaLiftRecordRepository.prototype, 'appendLiftRecords').mockImplementation(async function (
      this: PrismaLiftRecordRepository,
      ...args
    ) {
      if (++calls === 1) await new Promise((resolve) => setTimeout(resolve, 2_000));
      return append.apply(this, args);
    });

    const responses = await Promise.all([
      commit(USER_RACE, csv, oneStretch(dates)),
      commit(USER_RACE, csv, oneStretch(dates)),
    ]);

    expect(responses.map((r) => r.statusCode).sort()).toEqual([200, 409]);
    expect(responses.find((r) => r.statusCode === 409)?.json()).toMatchObject({ code: 'import-in-progress' });
    const sets = await owner.liftRecord.groupBy({ by: ['date', 'lift', 'setNum'], where: { userId: USER_RACE }, _count: true });
    expect(sets).toHaveLength(12);
    expect(sets.every((s) => s._count === 1)).toBe(true);
    expect(await written(USER_RACE)).toEqual({ sets: 12, macrocycles: 1, batches: 1 });
  });

  it('writes nothing when a later program’s macrocycle insert fails', async () => {
    const { csv, dates } = historyCsv('2024-01-01', 6, 1);
    const breakdown: ImportBreakdown = {
      stretches: [
        { program: '5-3-1', dates: dates.slice(0, 3), status: 'completed', statusChosen: false },
        { program: 'rpt', dates: dates.slice(3), status: 'completed', statusChosen: false },
      ],
      excludedDates: [],
      nonCycleDates: [],
    };
    // The first program's macrocycle and sets are written before the second insert fails.
    const createMany = PrismaMacrocycleRepository.prototype.createMany;
    let calls = 0;
    jest.spyOn(PrismaMacrocycleRepository.prototype, 'createMany').mockImplementation(async function (
      this: PrismaMacrocycleRepository,
      ...args
    ) {
      if (++calls === 2) throw new Error('forced macrocycle insert failure (#1254 test)');
      return createMany.apply(this, args);
    });

    const res = await commit(USER_MACROCYCLE_FAILS, csv, breakdown);

    expect(calls).toBe(2);
    expect(res.statusCode).toBe(500);
    expect(await written(USER_MACROCYCLE_FAILS)).toEqual({ sets: 0, macrocycles: 0, batches: 0 });
  });

  it('writes nothing when the batch save fails', async () => {
    const { csv, dates } = historyCsv('2024-01-01', 3, 1);
    const save = jest
      .spyOn(PrismaImportBatchRepository.prototype, 'save')
      .mockRejectedValue(new Error('forced batch save failure (#1254 test)'));

    const res = await commit(USER_BATCH_FAILS, csv, oneStretch(dates));

    expect(save).toHaveBeenCalledTimes(1);
    expect(res.statusCode).toBe(500);
    expect(await written(USER_BATCH_FAILS)).toEqual({ sets: 0, macrocycles: 0, batches: 0 });
  });

  it('writes nothing when a grouped batch save fails after the Source batch saved', async () => {
    const { csv, dates } = historyCsv('2024-01-01', 6, 1);
    const breakdown: ImportBreakdown = {
      stretches: [
        { program: '5-3-1', dates: dates.slice(0, 3), status: 'completed', statusChosen: false },
        { program: 'rpt', dates: dates.slice(3), status: 'completed', statusChosen: false },
      ],
      excludedDates: [],
      nonCycleDates: [],
    };
    const original = PrismaImportBatchRepository.prototype.save;
    let calls = 0;
    jest.spyOn(PrismaImportBatchRepository.prototype, 'save').mockImplementation(async function (
      this: PrismaImportBatchRepository,
      ...args
    ) {
      if (++calls === 2) throw new Error('forced grouped batch save failure (#1254 test)');
      return original.apply(this, args);
    });

    const res = await commit(USER_GROUP_FAILS, csv, breakdown);

    expect(calls).toBe(2);
    expect(res.statusCode).toBe(500);
    expect(await written(USER_GROUP_FAILS)).toEqual({ sets: 0, macrocycles: 0, batches: 0 });
  });

  it(
    'commits 5,000 rows dated before 20,000 stored ones, renumbering them all, inside the import transaction',
    async () => {
      // 20 stored legacy macrocycles of 1,000 sets each, all after the file's dates.
      const STORED_MACROCYCLES = 20;
      const SESSIONS_EACH = 50;
      const SETS = 5;
      await owner.macrocycle.createMany({
        data: Array.from({ length: STORED_MACROCYCLES }, (_, k) => ({
          userId: USER_ROW_LIMIT,
          program: 'rpt',
          macrocycleNum: k + 1,
          startDate: new Date(`${dayFrom('2010-01-01', k * 60)}T00:00:00Z`),
          endDate: new Date(`${dayFrom('2010-01-01', k * 60 + SESSIONS_EACH - 1)}T00:00:00Z`),
          status: 'unknown',
          origin: 'legacy',
        })),
      });
      const storedRecords: LiftRecord[] = Array.from({ length: STORED_MACROCYCLES }, (_, k) =>
        Array.from({ length: SESSIONS_EACH }, (_, d) =>
          LIFT_IDS.flatMap((lift) =>
            Array.from({ length: SETS }, (_, s) => ({
              program: 'rpt',
              macrocycleNum: k + 1,
              workoutNum: d + 1,
              date: new Date(`${dayFrom('2010-01-01', k * 60 + d)}T00:00:00Z`),
              lift,
              setNum: s + 1,
              weight: 100,
              reps: 5,
              notes: '',
            })),
          ),
        ).flat(),
      ).flat();
      await owner.liftRecord.createMany({ data: storedRecords.map((r) => ({ ...r, userId: USER_ROW_LIMIT })) });
      // Each stored macrocycle came from an earlier import, whose 1,000 keys the renumbering rewrites.
      await owner.importBatch.createMany({
        data: Array.from({ length: STORED_MACROCYCLES }, (_, k) => ({
          id: `${USER_ROW_LIMIT}-batch-${k + 1}`,
          userId: USER_ROW_LIMIT,
          program: 'rpt',
          destination: 'lift-records',
          // A JSON round trip gives Prisma a plain JSON value.
          preImage: JSON.parse(JSON.stringify(buildLiftRecordsPreImage(storedRecords.filter((r) => r.macrocycleNum === k + 1)))),
          createdAt: new Date(`${dayFrom('2020-01-01', k)}T00:00:00Z`),
        })),
      });
      expect((await written(USER_ROW_LIMIT)).sets).toBe(20_000);
      const keysOf = async (k: number) =>
        Object.keys((await owner.importBatch.findUnique({ where: { id: `${USER_ROW_LIMIT}-batch-${k}` } }))?.preImage ?? {});
      const firstKeys = (num: number) =>
        storedRecords.filter((r) => r.macrocycleNum === 1).map((r) => liftRecordNaturalKey({ ...r, macrocycleNum: num }));

      // 250 sessions × 4 lifts × 5 sets = 5,000 rows, all before 2010.
      const { csv, dates } = historyCsv('2000-01-01', 250, SETS);
      const started = Date.now();
      const res = await commit(USER_ROW_LIMIT, csv, oneStretch(dates));
      const durationMs = Date.now() - started;
      // The duration goes in the test output, as the criterion asks.
      console.log(`[#1254] 5,000-row commit renumbering 20,000 stored rows and 20 batches took ${durationMs} ms`);

      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({ created: 5_000 });
      expectWithinRowLimitBudget('the commit', durationMs);
      // The first stored import's keys now name macrocycle 2.
      expect((await keysOf(1)).sort()).toEqual(firstKeys(2).sort());
      const macrocycles = await owner.macrocycle.findMany({
        where: { userId: USER_ROW_LIMIT, program: 'rpt' },
        orderBy: { macrocycleNum: 'asc' },
      });
      // The import is oldest, so it's number 1 and every stored macrocycle moved up one.
      expect(macrocycles.map((m) => [m.macrocycleNum, m.origin])).toEqual([
        [1, 'imported'],
        ...Array.from({ length: STORED_MACROCYCLES }, (_, k) => [k + 2, 'legacy']),
      ]);
      expect(await owner.liftRecord.count({ where: { userId: USER_ROW_LIMIT, macrocycleNum: 1 } })).toBe(5_000);
      expect(await owner.liftRecord.count({ where: { userId: USER_ROW_LIMIT, macrocycleNum: STORED_MACROCYCLES + 1 } })).toBe(1_000);

      // Undo renumbers everything back, inside the same budget.
      const undoStarted = Date.now();
      const undone = await app.getHttpAdapter().getInstance().inject({
        method: 'POST',
        url: `/programs/rpt/import/${res.json<{ batchId: string }>().batchId}/undo`,
        headers: { authorization: `Bearer ${USER_ROW_LIMIT}` },
      });
      const undoMs = Date.now() - undoStarted;
      console.log(`[#1254] undoing it took ${undoMs} ms`);
      expect(undone.statusCode).toBe(200);
      expectWithinRowLimitBudget('the undo', undoMs);
      expect(await written(USER_ROW_LIMIT)).toEqual({ sets: 20_000, macrocycles: STORED_MACROCYCLES, batches: STORED_MACROCYCLES });
      expect((await keysOf(1)).sort()).toEqual(firstKeys(1).sort());
    },
    ROW_LIMIT_TEST_TIMEOUT_MS,
  );

  it('extends a stored macrocycle from a grown file, records the statuses chosen for it, and undoes them in any order (#1255)', async () => {
    const chosen = (dates: string[], status: 'overran' | 'abandoned'): ImportBreakdown => ({
      stretches: [{ program: 'rpt', dates, status, statusChosen: true }],
      excludedDates: [],
      nonCycleDates: [],
    });
    // Recent dates, so a status read again from the rows turns on them, not on their age.
    const start = ymd(new Date(Date.now() - 10 * DAY_MS));
    const at = (n: number) => new Date(`${dayFrom(start, n)}T00:00:00Z`);
    const first = historyCsv(start, 3, 1);
    const grown = historyCsv(start, 6, 1);
    const grownAgain = historyCsv(start, 8, 1);
    const firstRes = await commit(USER_GROWN, first.csv, oneStretch(first.dates));
    const [found] = await owner.macrocycle.findMany({ where: { userId: USER_GROWN } });
    const grownRes = await commit(USER_GROWN, grown.csv, chosen(grown.dates, 'overran'));
    const againRes = await commit(USER_GROWN, grownAgain.csv, chosen(grownAgain.dates, 'abandoned'));
    expect([firstRes.statusCode, grownRes.statusCode, againRes.statusCode]).toEqual([200, 200, 200]);
    expect(grownRes.json()).toMatchObject({ created: 12, assigned: { macrocycles: 0, extended: 1 } });
    expect(againRes.json()).toMatchObject({ created: 8, assigned: { macrocycles: 0, extended: 1 } });

    const [macrocycle, ...others] = await owner.macrocycle.findMany({ where: { userId: USER_GROWN } });
    expect(others).toEqual([]);
    expect(macrocycle).toMatchObject({ id: found?.id, origin: 'imported', status: 'abandoned', statusChosen: true, startDate: at(0), endDate: at(7) });
    const batchMacrocycles = async (id: string) =>
      (await owner.importBatch.findUnique({ where: { id } }))?.macrocycles;
    const ids = (res: typeof firstRes) => res.json<{ batchId: string }>().batchId;
    const id = macrocycle?.id;
    expect(await batchMacrocycles(ids(firstRes))).toEqual({ created: [id], extended: [], chosen: [] });
    expect(await batchMacrocycles(ids(grownRes))).toEqual({
      created: [],
      extended: [id],
      chosen: [{ id, chose: 'overran', before: { status: found?.status, statusChosen: false } }],
    });

    const undo = (batchId: string) =>
      app.getHttpAdapter().getInstance().inject({
        method: 'POST',
        url: `/programs/rpt/import/${batchId}/undo`,
        headers: { authorization: `Bearer ${USER_GROWN}` },
      });
    // The middle batch goes first. Its choice was made over, so the later batch, found through the
    // column's `chosen` list, takes what the middle one found as its own.
    expect((await undo(ids(grownRes))).statusCode).toBe(200);
    expect(await owner.macrocycle.findMany({ where: { userId: USER_GROWN } })).toEqual([
      expect.objectContaining({ id, status: 'abandoned', statusChosen: true }),
    ]);
    expect(await batchMacrocycles(ids(againRes))).toEqual({
      created: [],
      extended: [id],
      chosen: [{ id, chose: 'abandoned', before: { status: found?.status, statusChosen: false } }],
    });
    // Then the last: its choice goes, and the status is read again from the first file's rows,
    // 8 days old with workouts left: in progress.
    expect((await undo(ids(againRes))).statusCode).toBe(200);
    expect(await owner.macrocycle.findMany({ where: { userId: USER_GROWN } })).toEqual([
      expect.objectContaining({ id, status: 'in-progress', statusChosen: false, startDate: at(0), endDate: at(2) }),
    ]);
    expect((await undo(ids(firstRes))).statusCode).toBe(200);
    expect(await written(USER_GROWN)).toEqual({ sets: 0, macrocycles: 0, batches: 0 });
  });

  it('continues a run as current and undoes it, moving a set logged since to non-cycle workouts (#1180)', async () => {
    const server = app.getHttpAdapter().getInstance();
    const post = (query: string, csv: string, fields: Record<string, string>) => {
      const boundary = '----ContinueDbBoundary';
      return server.inject({
        method: 'POST',
        url: `/programs/rpt/import${query}`,
        headers: { 'content-type': `multipart/form-data; boundary=${boundary}`, authorization: `Bearer ${USER_CONTINUE}` },
        payload: [
          ...Object.entries(fields).flatMap(([name, value]) => [`--${boundary}`, `Content-Disposition: form-data; name="${name}"`, '', value]),
          `--${boundary}`,
          'Content-Disposition: form-data; name="file"; filename="upload.csv"',
          'Content-Type: text/csv',
          '',
          csv,
          `--${boundary}--`,
        ].join('\r\n'),
      });
    };
    const today = ymd(new Date());
    // Four RPT sessions, the last six days ago: workouts left, and recent enough to continue.
    const start = ymd(new Date(Date.now() - 12 * DAY_MS));
    const dates = [0, 2, 4, 6].map((n) => dayFrom(start, n));
    const days = [
      ['Bench Press', 'Barbell Row', 'Overhead Press'],
      ['Squat', 'Romanian Deadlift', 'Calf Raises'],
      ['Deadlift', 'Weighted Pull-ups', 'Dips'],
    ];
    const csv = [
      'Program,Date,Lift,Set #,Weight,Reps,Notes',
      ...dates.flatMap((date, i) => (days[i % 3] ?? []).map((lift) => `rpt,${date},${lift},1,100,8,`)),
    ].join('\n');

    const assigned = await post('?mode=assign&destination=lift-records', csv, { today });
    expect(assigned.statusCode).toBe(200);
    const offer = assigned.json<ImportAssignResponse>().continue;
    if (!offer) throw new Error('expected a continue offer');
    const breakdown: ImportBreakdown = {
      ...oneStretch(dates),
      continue: { stretch: 0, maxes: offer.maxes.map((m) => ({ lift: m.lift, weight: m.computed ?? 100 })) },
    };
    const committed = await post('?mode=commit&destination=lift-records', csv, { today, breakdown: JSON.stringify(breakdown) });
    expect(committed.statusCode).toBe(200);
    const batchId = committed.json<{ batchId: string }>().batchId;

    const [run, ...others] = await owner.macrocycle.findMany({ where: { userId: USER_CONTINUE } });
    expect(others).toEqual([]);
    expect(run).toMatchObject({ origin: 'live', status: 'in-progress', importedThrough: new Date(`${dayFrom(start, 6)}T00:00:00Z`) });
    expect((await owner.importBatch.findUnique({ where: { id: batchId } }))?.macrocycles).toMatchObject({
      continued: { id: run?.id, ended: null, dashboard: null, activeProgram: null },
    });
    expect(await owner.userSettings.findUnique({ where: { userId: USER_CONTINUE } })).toMatchObject({ activeProgram: 'rpt' });

    const logged = await server.inject({
      method: 'POST',
      url: '/programs/rpt/lift-records',
      headers: {
        'content-type': 'application/json',
        [MACROCYCLE_ID_HEADER]: run?.id ?? '',
        authorization: `Bearer ${USER_CONTINUE}`,
      },
      payload: JSON.stringify({ lift: 'Bench Press', setNum: 1, weight: 140, reps: 6, macrocycleNum: run?.macrocycleNum, workoutNum: 5, date: today }),
    });
    expect(logged.statusCode).toBe(201);

    const undone = await server.inject({
      method: 'POST',
      url: `/programs/rpt/import/${batchId}/undo`,
      headers: { authorization: `Bearer ${USER_CONTINUE}` },
    });
    expect(undone.statusCode).toBe(200);
    expect(await owner.liftRecord.findMany({ where: { userId: USER_CONTINUE } })).toEqual([
      expect.objectContaining({ program: NON_CYCLE_PROGRAM, weight: 140, reps: 6 }),
    ]);
    expect(await owner.macrocycle.count({ where: { userId: USER_CONTINUE, program: 'rpt' } })).toBe(0);
    expect(await owner.macrocycleScheduledWorkout.count({ where: { userId: USER_CONTINUE } })).toBe(0);
    expect(await owner.trainingMax.count({ where: { userId: USER_CONTINUE } })).toBe(0);
    expect(await owner.macrocycleDashboard.count({ where: { userId: USER_CONTINUE } })).toBe(0);
    expect(await owner.userSettings.findUnique({ where: { userId: USER_CONTINUE } })).toMatchObject({ activeProgram: null });
  });

  it('continues a run over an empty live macrocycle, removing it, and undo recreates it with its id, overrides and focus state (#1354, #1359)', async () => {
    const server = app.getHttpAdapter().getInstance();
    const authorization = `Bearer ${USER_CONTINUE_EMPTY}`;
    const where = { userId: USER_CONTINUE_EMPTY };
    const today = ymd(new Date());
    // Every day, so the live macrocycle has a schedule for undo to restore.
    const scheduled = await server.inject({
      method: 'PATCH',
      url: '/users/me/settings',
      headers: { 'content-type': 'application/json', authorization },
      payload: JSON.stringify({ workoutSchedule: { type: 'fixed', days: [0, 1, 2, 3, 4, 5, 6] } }),
    });
    expect(scheduled.statusCode).toBe(200);
    // An empty live macrocycle started two days ago, after the run below ends.
    const initialized = await injectPage(app, {
      method: 'POST',
      url: '/programs/rpt/macrocycles/initialize',
      headers: { 'content-type': 'application/json', authorization },
      payload: JSON.stringify({ macrocycleDate: ymd(new Date(Date.now() - 2 * DAY_MS)) }),
    });
    expect(initialized.statusCode).toBe(201);
    // A rescheduled workout, a skipped one, a swapped lift and focus choices on it (#1359).
    const write = async (method: 'PATCH' | 'POST' | 'PUT', url: string, body: unknown) =>
      (
        await injectPage(app, {
          method,
          url,
          headers: { 'content-type': 'application/json', authorization },
          payload: JSON.stringify(body),
        })
      ).statusCode;
    const workout = (n: number) => `/programs/rpt/macrocycles/1/workouts/${n}`;
    expect(await write('PATCH', `${workout(1)}/reschedule`, { newDate: ymd(new Date(Date.now() - DAY_MS)) })).toBe(204);
    expect(await write('POST', `${workout(2)}/skip`, { reason: 'travelling' })).toBe(204);
    expect(await write('POST', `${workout(3)}/lift-overrides`, { action: 'replace', lift: 'Deadlift', replacedBy: 'Trap Bar Deadlift' })).toBe(201);
    expect(await write('POST', `${workout(3)}/lift-overrides`, { action: 'add', lift: 'Face Pull' })).toBe(201);
    const focusState = { modes: { b1: 'pick' }, picks: { b1: ['Hammer Curl'] }, trims: {}, placement: 'after', order: null, dismissed: true };
    expect(await write('PUT', '/programs/rpt/workouts/3/focus-state', focusState)).toBe(200);
    const stored = async () => ({
      dateOverrides: await owner.workoutDateOverride.findMany({ where, select: { macrocycleNum: true, workoutNum: true, newDate: true } }),
      skips: await owner.workoutSkipOverride.findMany({ where, select: { macrocycleNum: true, workoutNum: true, reason: true } }),
      // In the order they apply, which is the order they were saved.
      liftOverrides: await owner.workoutLiftOverride.findMany({
        where,
        select: { macrocycleNum: true, workoutNum: true, lift: true, action: true, replacedBy: true },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      }),
      focus: await owner.focusDayState.findMany({ where, select: { macrocycleNum: true, workoutNum: true, state: true } }),
      macrocycles: await owner.macrocycle.findMany({
        where,
        select: { id: true, macrocycleNum: true, startDate: true, endDate: true, status: true, origin: true, importedThrough: true },
      }),
      schedule: await owner.macrocycleScheduledWorkout.findMany({
        where,
        select: { macrocycleNum: true, workoutNum: true, weekNum: true, scheduledDate: true },
        orderBy: { workoutNum: 'asc' },
      }),
      dashboard: await owner.macrocycleDashboard.findMany({
        where,
        select: { macrocycleNum: true, macrocycleUnit: true, macrocycleDate: true, sheetName: true, macrocycleStartWeekday: true, programType: true },
      }),
    });
    const before = await stored();
    const [live] = before.macrocycles;
    if (!live) throw new Error('expected the live macrocycle');
    expect(before.schedule.length).toBeGreaterThan(0);
    expect(before.dateOverrides).toHaveLength(1);
    expect(before.skips).toEqual([{ macrocycleNum: 1, workoutNum: 2, reason: 'travelling' }]);
    expect(before.liftOverrides.map((o) => o.action)).toEqual(['replace', 'add']);
    expect(before.focus).toEqual([{ macrocycleNum: 1, workoutNum: 3, state: focusState }]);

    const post = (query: string, csv: string, fields: Record<string, string>) => {
      const boundary = '----ContinueEmptyDbBoundary';
      return server.inject({
        method: 'POST',
        url: `/programs/rpt/import${query}`,
        headers: { 'content-type': `multipart/form-data; boundary=${boundary}`, authorization },
        payload: [
          ...Object.entries(fields).flatMap(([name, value]) => [`--${boundary}`, `Content-Disposition: form-data; name="${name}"`, '', value]),
          `--${boundary}`,
          'Content-Disposition: form-data; name="file"; filename="upload.csv"',
          'Content-Type: text/csv',
          '',
          csv,
          `--${boundary}--`,
        ].join('\r\n'),
      });
    };
    // Four RPT sessions, the last six days ago.
    const start = ymd(new Date(Date.now() - 12 * DAY_MS));
    const dates = [0, 2, 4, 6].map((n) => dayFrom(start, n));
    const csv = [
      'Program,Date,Lift,Set #,Weight,Reps,Notes',
      ...dates.map((date) => `rpt,${date},Bench Press,1,100,8,`),
    ].join('\n');

    const assigned = await post('?mode=assign&destination=lift-records', csv, { today });
    expect(assigned.statusCode).toBe(200);
    const offer = assigned.json<ImportAssignResponse>().continue;
    expect(offer?.live).toEqual({ id: live.id, macrocycleNum: 1, sets: 0 });
    const breakdown: ImportBreakdown = {
      ...oneStretch(dates),
      continue: { stretch: 0, removeLive: live.id, maxes: (offer?.maxes ?? []).map((m) => ({ lift: m.lift, weight: m.computed ?? 100 })) },
    };
    const committed = await post('?mode=commit&destination=lift-records', csv, { today, breakdown: JSON.stringify(breakdown) });
    expect(committed.statusCode).toBe(200);
    const batchId = committed.json<{ batchId: string }>().batchId;

    const continued = await stored();
    const [run, ...others] = continued.macrocycles;
    expect(others).toEqual([]);
    // Removing it removed its overrides and focus state, so undo is what brings them back.
    expect([continued.dateOverrides, continued.skips, continued.liftOverrides, continued.focus]).toEqual([[], [], [], []]);
    expect(run).toMatchObject({ macrocycleNum: 1, origin: 'live', startDate: new Date(`${start}T00:00:00Z`) });
    expect(run?.id).not.toBe(live.id);
    expect((await owner.importBatch.findUnique({ where: { id: batchId } }))?.macrocycles).toMatchObject({
      continued: { id: run?.id, ended: null, removed: { id: live.id, schedule: expect.any(Array) } },
    });

    const undone = await server.inject({ method: 'POST', url: `/programs/rpt/import/${batchId}/undo`, headers: { authorization } });
    expect(undone.statusCode).toBe(200);
    expect(await stored()).toEqual(before);
  });

  it("lists only the lifter's own imports, as the restricted role (#1257)", async () => {
    const list = async (user: string) => {
      const res = await app.getHttpAdapter().getInstance().inject({
        method: 'GET',
        url: '/programs/rpt/import/batches',
        headers: { authorization: `Bearer ${user}` },
      });
      expect(res.statusCode).toBe(200);
      return res.json<Array<{ id: string; macrocycleIds: string[] }>>();
    };
    const imported = async (user: string, start: string) => {
      const { csv, dates } = historyCsv(start, 3, 1);
      const res = await commit(user, csv, oneStretch(dates));
      expect(res.statusCode).toBe(200);
      return res.json<{ batchId: string }>().batchId;
    };
    const mine = await imported(USER_LIST_A, '2024-03-01');
    const theirs = await imported(USER_LIST_B, '2024-03-01');
    const macrocycleOf = async (user: string) => (await owner.macrocycle.findMany({ where: { userId: user } })).map((m) => m.id);

    expect(await list(USER_LIST_A)).toEqual([{ id: mine, program: 'rpt', createdAt: expect.any(String), macrocycleIds: await macrocycleOf(USER_LIST_A) }]);
    expect(await list(USER_LIST_B)).toEqual([{ id: theirs, program: 'rpt', createdAt: expect.any(String), macrocycleIds: await macrocycleOf(USER_LIST_B) }]);

    // A batch saved before #1255 records no macrocycles: its created keys' numbers, read in SQL, name them.
    await owner.importBatch.update({ where: { id: mine }, data: { macrocycles: Prisma.DbNull } });
    expect(await list(USER_LIST_A)).toEqual([{ id: mine, program: 'rpt', createdAt: expect.any(String), macrocycleIds: await macrocycleOf(USER_LIST_A) }]);
  });
});
