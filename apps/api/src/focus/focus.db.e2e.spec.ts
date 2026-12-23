// Real-Postgres E2E suite for focus work (#1056). Postgres is provisioned by
// jest.global-setup.js, which exposes LIFTING_TC_DATABASE_URL (the restricted lifting_app
// role) and LIFTING_TC_OWNER_DATABASE_URL (the owner). As in programs.db.e2e.spec.ts:
//   - `app` boots against the restricted role, so every HTTP assertion below runs through
//     RlsInterceptor and the focus tables' forced row-level security, as production does;
//   - `prisma` is the owner connection, used only to clean up, seed lift records and
//     assert stored rows across synthetic users.
// The row-level-security policies themselves are proven in rls.db.e2e.spec.ts.
import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { PrismaClient } from '@prisma/client';
import { Client } from 'pg';
import { defaultFocusPool, defaultPoolEntry } from '@lifting-logbook/core';
import type {
  FocusBlockResponse,
  FocusBlockSummaryResponse,
  FocusDayPlanResponse,
  FocusDayState,
  FocusPoolEntry,
} from '@lifting-logbook/types';
import {
  FOCUS_BLOCK_STALE_CODE,
  IDEMPOTENCY_KEY_HEADER,
  STRENGTH_QUALITIES,
  emptyFocusDayState,
} from '@lifting-logbook/types/values';
import { PrismaLiftRecordRepository } from '../adapters/prisma/lift-record.repository';
import { createTestApp } from '../testing/create-test-app';

// See programs.db.e2e.spec.ts (#567): headroom for a contended full-suite Windows run.
const DB_E2E_HOOK_TIMEOUT_MS = 30_000;

const USER_OWNER = 'db-e2e-focus';
const USER_OTHER = 'db-e2e-focus-other';
// Its own user, so a failure there leaves no blocks behind for the owner's tests.
const USER_SUCCESSOR = 'db-e2e-focus-successor';
// The concurrent-write tests' user (#1230), so their blocks never enter another test's reads.
const USER_RACE = 'db-e2e-focus-race';
// The successor date-edit tests' user (#1226).
const USER_DATES = 'db-e2e-focus-dates';
// The idempotency key tests' users (#2404).
const USER_KEYS = 'db-e2e-focus-keys';
const USER_KEYS_OTHER = 'db-e2e-focus-keys-other';
// The strength quality tests' user (#2306).
const USER_QUALITY = 'db-e2e-focus-quality';
// The macrocycle block test's user (#2672), whose macrocycle no other test reads.
const USER_MACRO = 'db-e2e-focus-macrocycle';
const USERS = [USER_MACRO, USER_QUALITY, USER_OWNER, USER_OTHER, USER_SUCCESSOR, USER_RACE, USER_DATES, USER_KEYS, USER_KEYS_OTHER];
const PROGRAM = '5-3-1';
const TODAY = '2026-10-25';

const APP_ROLE_URL = process.env.LIFTING_TC_DATABASE_URL;
const OWNER_DATABASE_URL = process.env.LIFTING_TC_OWNER_DATABASE_URL;
const describeOrSkip = APP_ROLE_URL && OWNER_DATABASE_URL ? describe : describe.skip;
// Only read inside the guarded describe, so the '' fallback never runs (as in rls.db.e2e.spec.ts).
const OWNER_URL = OWNER_DATABASE_URL ?? '';

function entry(lift: string, overrides: Partial<FocusPoolEntry> = {}): FocusPoolEntry {
  return { ...defaultPoolEntry(lift), ...overrides };
}

function blockBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    area: 'Biceps',
    period: 'monthly',
    align: 'calendar',
    start: '2026-10-01',
    selection: 'rules',
    overlap: 'reduce',
    progression: 'double',
    timer: { prep: 10, set: 40, rest: 60 },
    onEnd: 'prompt',
    nextArea: null,
    pool: [entry('Hammer Curl', { lastReps: [12, 11, 10] }), entry('Incline DB Curl')],
    ...overrides,
  };
}

async function cleanUsers(prisma: PrismaClient): Promise<void> {
  await prisma.focusBlock.deleteMany({ where: { userId: { in: USERS } } });
  await prisma.focusDayState.deleteMany({ where: { userId: { in: USERS } } });
  await prisma.userSettings.deleteMany({ where: { userId: { in: USERS } } });
  await prisma.liftRecord.deleteMany({ where: { userId: { in: USERS } } });
  await prisma.idempotencyKey.deleteMany({ where: { userId: { in: USERS } } });
  await prisma.macrocycleScheduledWorkout.deleteMany({ where: { userId: { in: USERS } } });
  await prisma.macrocycle.deleteMany({ where: { userId: { in: USERS } } });
}

describeOrSkip('Focus work HTTP (e2e, PrismaRepositoryFactory)', () => {
  let app: NestFastifyApplication;
  let prisma: PrismaClient;

  const as = (user: string) => (method: string, url: string, body?: unknown) =>
    app.getHttpAdapter().getInstance().inject({
      method: method as 'GET',
      url,
      headers:
        body === undefined
          ? { authorization: `Bearer ${user}` }
          : { 'content-type': 'application/json', authorization: `Bearer ${user}` },
      ...(body === undefined ? {} : { payload: JSON.stringify(body) }),
    });
  const owner = as(USER_OWNER);
  const other = as(USER_OTHER);

  beforeAll(async () => {
    // Allowed by jest.env.setup.js Proxy because value === LIFTING_TC_DATABASE_URL.
    process.env.DATABASE_URL = APP_ROLE_URL;
    prisma = new PrismaClient({ datasources: { db: { url: OWNER_URL } } });
    await cleanUsers(prisma);

    app = await createTestApp();
  }, DB_E2E_HOOK_TIMEOUT_MS);

  afterAll(async () => {
    await app?.close();
    await cleanUsers(prisma).catch(() => undefined);
    await prisma?.$disconnect();
  }, DB_E2E_HOOK_TIMEOUT_MS);

  let blockId = '';

  // #2306, in the restricted role the app runs as.
  it('stores every strength quality as an area and a next area', async () => {
    const quality = as(USER_QUALITY);
    for (const area of STRENGTH_QUALITIES) {
      const res = await quality('POST', `/focus/blocks?today=${TODAY}`, blockBody({ area, nextArea: area, pool: defaultFocusPool(area) }));
      expect([area, res.statusCode]).toEqual([area, 201]);
    }
    const rows = await prisma.focusBlock.findMany({ where: { userId: USER_QUALITY } });
    expect(rows.map((row) => row.area).sort()).toEqual([...STRENGTH_QUALITIES].sort());
    expect(rows.every((row) => row.nextArea === row.area)).toBe(true);
  });

  it('refuses an unknown quality in the database itself, as the restricted role', async () => {
    const client = new Client({ connectionString: APP_ROLE_URL });
    await client.connect();
    try {
      const role = await client.query<{ rolsuper: boolean; rolbypassrls: boolean }>(
        'SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user',
      );
      expect(role.rows[0]).toEqual({ rolsuper: false, rolbypassrls: false });
      for (const [column, constraint] of [
        ['area', 'focus_block_area_check'],
        ['nextArea', 'focus_block_next_area_check'],
      ]) {
        await client.query('BEGIN');
        await client.query("SELECT set_config('app.current_user_id', $1, true)", [USER_QUALITY]);
        await expect(
          client.query(`UPDATE "focus_block" SET "${column}" = 'Speed' WHERE "userId" = $1`, [USER_QUALITY]),
        ).rejects.toMatchObject({ constraint });
        await client.query('ROLLBACK');
      }
    } finally {
      await client.end();
    }
  });

  it('POST /focus/blocks stores the block, with its pool and timer as JSON', async () => {
    const res = await owner('POST', `/focus/blocks?today=${TODAY}`, blockBody());
    expect(res.statusCode).toBe(201);
    const block = res.json() as FocusBlockResponse;
    blockId = block.id;
    expect(block).toMatchObject({ status: 'active', rangeStart: '2026-10-01', rangeEnd: '2026-10-31', priority: 1 });

    const row = await prisma.focusBlock.findUnique({ where: { id: blockId } });
    expect(row?.userId).toBe(USER_OWNER);
    expect(row?.series).toBe(blockId);
    expect(row?.start.toISOString()).toBe('2026-10-01T00:00:00.000Z');
    expect(row?.timer).toEqual({ prep: 10, set: 40, rest: 60 });
    expect(row?.pool).toEqual([entry('Hammer Curl', { lastReps: [12, 11, 10] }), entry('Incline DB Curl')]);
  });

  it('GET /focus/blocks reads the block back, and shows it to no one else', async () => {
    const list = (await owner('GET', `/focus/blocks?today=${TODAY}`)).json() as FocusBlockResponse[];
    expect(list.map((block) => block.id)).toEqual([blockId]);
    expect(list[0]?.pool[0]?.lastReps).toEqual([12, 11, 10]);
    expect((await other('GET', `/focus/blocks?today=${TODAY}`)).json()).toEqual([]);
  });

  it('PATCH and DELETE are scoped to the owner', async () => {
    expect((await other('PATCH', `/focus/blocks/${blockId}?today=${TODAY}`, { area: 'Core' })).statusCode).toBe(404);
    expect((await other('DELETE', `/focus/blocks/${blockId}`)).statusCode).toBe(404);
    expect((await prisma.focusBlock.findUnique({ where: { id: blockId } }))?.area).toBe('Biceps');

    const res = await owner('PATCH', `/focus/blocks/${blockId}?today=${TODAY}`, { area: 'Triceps', pool: [entry('Rope Pushdown')] });
    expect(res.statusCode).toBe(200);
    const row = await prisma.focusBlock.findUnique({ where: { id: blockId } });
    expect(row?.area).toBe('Triceps');
    expect(row?.pool).toEqual([entry('Rope Pushdown')]);
  });

  it('stores the deload choice, none until one is chosen, and the CHECK refuses another (#2234)', async () => {
    expect((await prisma.focusBlock.findUnique({ where: { id: blockId } }))?.deload).toBe('none');
    const res = await owner('PATCH', `/focus/blocks/${blockId}?today=${TODAY}`, { deload: 'skip' });
    expect(res.statusCode).toBe(200);
    expect((await prisma.focusBlock.findUnique({ where: { id: blockId } }))?.deload).toBe('skip');
    const list = (await owner('GET', `/focus/blocks?today=${TODAY}`)).json() as FocusBlockResponse[];
    expect(list.find((block) => block.id === blockId)?.deload).toBe('skip');
    await expect(prisma.focusBlock.update({ where: { id: blockId }, data: { deload: 'half' } })).rejects.toThrow(
      /focus_block_deload_check/,
    );
  });

  it("stores a macrocycle block's dates, and reads its end from its macrocycle's schedule (#2672)", async () => {
    const macro = as(USER_MACRO);
    const body = blockBody({ period: 'macrocycle', align: 'custom', start: '2026-11-02', macrocycleStart: '2026-11-02', end: '2027-01-22' });
    const created = await macro('POST', `/focus/blocks?today=${TODAY}`, body);
    expect(created.statusCode).toBe(201);
    const { id } = created.json() as FocusBlockResponse;
    const row = await prisma.focusBlock.findUnique({ where: { id } });
    expect(row).toMatchObject({ period: 'macrocycle', macrocycleStart: new Date('2026-11-02'), end: new Date('2027-01-22') });

    await prisma.macrocycle.create({
      data: { userId: USER_MACRO, program: PROGRAM, macrocycleNum: 4, startDate: new Date('2026-11-02'), status: 'in-progress', origin: 'live' },
    });
    await prisma.macrocycleScheduledWorkout.createMany({
      data: [
        { userId: USER_MACRO, program: PROGRAM, macrocycleNum: 4, workoutNum: 1, weekNum: 1, scheduledDate: new Date('2026-11-02') },
        { userId: USER_MACRO, program: PROGRAM, macrocycleNum: 4, workoutNum: 2, weekNum: 16, scheduledDate: new Date('2027-02-19') },
      ],
    });
    const listed = (await macro('GET', `/focus/blocks?today=${TODAY}`)).json() as FocusBlockResponse[];
    expect(listed).toMatchObject([{ id, end: '2027-02-19', rangeEnd: '2027-02-19' }]);

    // A quarter drops the dates, as the CHECK requires.
    expect((await macro('PATCH', `/focus/blocks/${id}?today=${TODAY}`, { period: 'quarterly' })).statusCode).toBe(200);
    expect(await prisma.focusBlock.findUnique({ where: { id } })).toMatchObject({ period: 'quarterly', macrocycleStart: null, end: null });
    await expect(prisma.focusBlock.update({ where: { id }, data: { end: new Date('2027-01-22') } })).rejects.toThrow(
      /focus_block_macrocycle_dates_check/,
    );
  });

  it('maps the (series, start) unique constraint to 409', async () => {
    const res = await owner('POST', `/focus/blocks?today=${TODAY}`, blockBody({ series: blockId }));
    expect(res.statusCode).toBe(409);
  });

  it('PUT /focus/blocks/order rewrites priorities', async () => {
    const second = (await owner('POST', `/focus/blocks?today=${TODAY}`, blockBody({ area: 'Core' }))).json() as FocusBlockResponse;
    const res = await owner('PUT', `/focus/blocks/order?today=${TODAY}`, { ids: [second.id, blockId] });
    expect(res.statusCode).toBe(200);
    const rows = await prisma.focusBlock.findMany({ where: { userId: USER_OWNER }, orderBy: { priority: 'asc' } });
    expect(rows.map((row) => [row.id, row.priority])).toEqual([
      [second.id, 1],
      [blockId, 2],
    ]);
    expect((await owner('DELETE', `/focus/blocks/${second.id}`)).statusCode).toBe(204);
  });

  it('creates an auto-roll successor on read exactly once, even for concurrent reads', async () => {
    const ended = (
      await owner(
        'POST',
        `/focus/blocks?today=${TODAY}`,
        blockBody({ area: 'Chest', period: 'quarterly', start: '2026-07-01', onEnd: 'autoroll', nextArea: 'Back' }),
      )
    ).json() as FocusBlockResponse;

    const reads = await Promise.all([1, 2, 3].map(() => owner('GET', `/focus/blocks?today=${TODAY}`)));
    for (const read of reads) expect(read.statusCode).toBe(200);

    const successors = await prisma.focusBlock.findMany({ where: { userId: USER_OWNER, series: ended.series, start: new Date('2026-10-01') } });
    expect(successors).toHaveLength(1);
    expect(successors[0]).toMatchObject({ area: 'Back', onEnd: 'prompt', nextArea: null });
    expect(successors[0]?.pool).toEqual(defaultFocusPool('Back'));

    // Declining it flips the predecessor to prompt, so no later read recreates it.
    expect((await owner('DELETE', `/focus/blocks/${successors[0]?.id}`)).statusCode).toBe(204);
    await owner('GET', `/focus/blocks?today=${TODAY}`);
    expect(await prisma.focusBlock.count({ where: { userId: USER_OWNER, series: ended.series } })).toBe(1);
    expect((await prisma.focusBlock.findUnique({ where: { id: ended.id } }))?.onEnd).toBe('prompt');
    expect((await owner('DELETE', `/focus/blocks/${ended.id}`)).statusCode).toBe(204);
  });

  // ADR-039, Amendment 4 (#1222): a stored, still-queued successor follows its block's
  // settings edits, except a field the lifter already changed on the successor.
  it('carries a settings edit into the stored queued successor, keeping its own edits', async () => {
    const lifter = as(USER_SUCCESSOR);
    try {
      const october = (
        await lifter('POST', `/focus/blocks?today=${TODAY}`, blockBody({ area: 'Core', onEnd: 'autoroll', nextArea: 'Calves' }))
      ).json() as FocusBlockResponse;
      expect((await lifter('GET', `/focus/blocks?today=${TODAY}`)).statusCode).toBe(200);
      const stored = await prisma.focusBlock.findFirst({
        where: { userId: USER_SUCCESSOR, series: october.series, start: new Date('2026-11-01') },
      });
      expect(stored).toMatchObject({ progression: 'double', selection: 'rules', overlap: 'reduce' });
      if (!stored) throw new Error('the read stored no successor');

      const patch = (id: string, body: unknown) => lifter('PATCH', `/focus/blocks/${id}?today=${TODAY}`, body);
      expect((await patch(stored.id, { overlap: 'skip' })).statusCode).toBe(200);
      const res = await patch(october.id, {
        progression: 'percent_wave',
        selection: 'rotate',
        overlap: 'swap',
        timer: { prep: 10, set: 40, rest: 90 },
      });
      expect(res.statusCode).toBe(200);

      const row = await prisma.focusBlock.findUnique({ where: { id: stored.id } });
      expect(row).toMatchObject({
        area: 'Calves',
        progression: 'percent_wave',
        selection: 'rotate',
        overlap: 'skip',
        timer: { prep: 10, set: 40, rest: 90 },
        pool: stored.pool,
      });
    } finally {
      // Pass or fail: the migration test below re-adds the old CHECK, which a stored
      // percent_wave row would violate.
      await prisma.focusBlock.deleteMany({ where: { userId: USER_SUCCESSOR } });
    }
  });

  // Migration 20261111120000_focus_progression_types (#1213), run against blocks stored under
  // the old focus vocabulary. It runs as one query string, as Prisma Migrate sends it, by a
  // table owner that is neither superuser nor BYPASSRLS, so the FORCE ROW LEVEL SECURITY
  // handling is what lets its UPDATE see the rows. Everything happens inside a transaction
  // that is rolled back, so the role, the schema and the other tests are untouched.
  it('migrates fixed to manual and tm to percent_wave, keeping double and rpe, as a non-bypass owner', async () => {
    const migration = readFileSync(
      join(__dirname, '../../prisma/migrations/20261111120000_focus_progression_types/migration.sql'),
      'utf8',
    );
    const client = new Client({ connectionString: OWNER_URL });
    await client.connect();
    let migrated: Record<string, string> = {};
    try {
      await client.query('BEGIN');
      // The constraint as migration 20261025000000_add_focus_work created it.
      await client.query('ALTER TABLE "focus_block" DROP CONSTRAINT "focus_block_progression_check"');
      await client.query(
        `ALTER TABLE "focus_block" ADD CONSTRAINT "focus_block_progression_check" CHECK ("progression" IN ('double', 'fixed', 'tm', 'rpe'))`,
      );
      for (const progression of ['double', 'fixed', 'tm', 'rpe']) {
        await client.query(
          `INSERT INTO "focus_block" ("id", "userId", "series", "area", "period", "align", "start", "selection", "overlap", "progression", "priority", "timer", "onEnd", "nextArea", "pool")
           VALUES ($1, $2, $1, 'Biceps', 'monthly', 'calendar', '2026-10-01', 'rules', 'reduce', $3, 1, '{"prep":10,"set":45,"rest":60}', 'prompt', NULL, '[]')`,
          [`migrate-${progression}`, USER_OTHER, progression],
        );
      }
      await client.query('CREATE ROLE "focus_migration_owner" NOSUPERUSER NOBYPASSRLS');
      await client.query('ALTER TABLE "focus_block" OWNER TO "focus_migration_owner"');
      await client.query('SET LOCAL ROLE "focus_migration_owner"');
      await client.query(migration);
      await client.query('RESET ROLE');
      const { rows } = await client.query<{ id: string; progression: string }>(
        `SELECT "id", "progression" FROM "focus_block" WHERE "id" LIKE 'migrate-%'`,
      );
      migrated = Object.fromEntries(rows.map((row) => [row.id.replace('migrate-', ''), row.progression]));
    } finally {
      await client.query('ROLLBACK');
      await client.end();
    }

    expect(migrated).toEqual({ double: 'double', fixed: 'manual', tm: 'percent_wave', rpe: 'rpe' });
    expect(await prisma.focusBlock.count({ where: { id: { startsWith: 'migrate-' } } })).toBe(0);
  });

  it('PUT /focus/settings stores the guide on user_settings', async () => {
    const res = await owner('PUT', '/focus/settings', { sets: 6, minutes: 15 });
    expect(res.statusCode).toBe(200);
    const row = await prisma.userSettings.findUnique({ where: { userId: USER_OWNER } });
    expect(row).toMatchObject({ focusBudgetSets: 6, focusBudgetMinutes: 15 });
    expect((await owner('GET', '/focus/settings')).json()).toEqual({ sets: 6, minutes: 15 });
    expect((await other('GET', '/focus/settings')).json()).toEqual({ sets: 9, minutes: 20 });
  });

  it('PUT /focus-state upserts one row per workout and keeps users apart', async () => {
    const url = `/programs/${PROGRAM}/workouts/1/focus-state`;
    const state: FocusDayState = {
      ...emptyFocusDayState(),
      trims: { [blockId]: ['Rope Pushdown'] },
      placement: 'before',
    };
    expect((await owner('PUT', url, state)).statusCode).toBe(200);
    expect((await owner('PUT', url, { ...state, dismissed: true })).statusCode).toBe(200);
    const rows = await prisma.focusDayState.findMany({ where: { userId: USER_OWNER } });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ program: PROGRAM, macrocycleNum: 1, workoutNum: 1 });
    expect(rows[0]?.state).toEqual({ ...state, dismissed: true });
    expect((await other('GET', url)).json()).toEqual(emptyFocusDayState());
  });

  it('GET /focus plans the workout from the stored block, guide and day state', async () => {
    const res = await owner('GET', `/programs/${PROGRAM}/workouts/1/focus?today=${TODAY}`);
    expect(res.statusCode).toBe(200);
    const plan = res.json() as FocusDayPlanResponse;
    expect(plan.plannedLifts.length).toBeGreaterThan(0);
    expect(plan.budget).toEqual({ sets: 6, minutes: 15 });
    expect(plan.groups.map((group) => [group.block.id, group.trimmed])).toEqual([[blockId, ['Rope Pushdown']]]);
    expect(plan.sets).toBe(0);
  });

  describe('a lift under any stored spelling (#1135)', () => {
    const record = (lift: string, date: string, weight: number, setNum = 1) => ({
      userId: USER_OWNER,
      program: PROGRAM,
      macrocycleNum: 1,
      workoutNum: 1,
      date: new Date(`${date}T00:00:00.000Z`),
      lift,
      setNum,
      weight,
      reps: 5,
    });

    beforeEach(async () => {
      await prisma.liftRecord.deleteMany({ where: { userId: { in: USERS } } });
      await prisma.liftRecord.createMany({
        data: [
          record('Bench Press', '2026-10-10', 200),
          record('bench-press', '2026-10-11', 210),
          record('Bench P.', '2026-10-12', 220),
          record('Flat Bench Press', '2026-10-13', 230),
          record('Back Squat', '2026-10-10', 300),
          record('bench-press', '2026-12-01', 999),
          { ...record('bench-press', '2026-10-10', 888), userId: USER_OTHER },
        ],
      });
    });

    it('getRecordsForLifts finds rows under every spelling, keeping how each is stored', async () => {
      const repository = new PrismaLiftRecordRepository(prisma, USER_OWNER);
      const records = await repository.getRecordsForLifts(['Bench Press'], new Date('2026-10-31T00:00:00.000Z'));
      expect(records.map((r) => [r.lift, r.weight]).sort()).toEqual([
        ['Bench P.', 220],
        ['Bench Press', 200],
        ['Flat Bench Press', 230],
        ['bench-press', 210],
      ]);
    });

    it('getRecordsForLifts finds them from the catalog id too', async () => {
      const repository = new PrismaLiftRecordRepository(prisma, USER_OWNER);
      const records = await repository.getRecordsForLifts(['bench-press'], new Date('2026-10-31T00:00:00.000Z'));
      expect(records).toHaveLength(4);
    });

    it('getRecordsForLifts leaves out records before `from` (#1221)', async () => {
      const repository = new PrismaLiftRecordRepository(prisma, USER_OWNER);
      const records = await repository.getRecordsForLifts(
        ['Bench Press'],
        new Date('2026-10-31T00:00:00.000Z'),
        new Date('2026-10-12T00:00:00.000Z'),
      );
      expect(records.map((r) => r.weight).sort()).toEqual([220, 230]);
    });

    it('a block summary counts the name and its catalog id under the restricted role, for that user only', async () => {
      const created = await owner(
        'POST',
        `/focus/blocks?today=${TODAY}`,
        blockBody({ area: 'Chest', pool: [entry('Bench Press')] }),
      );
      expect(created.statusCode).toBe(201);
      const { id } = created.json() as FocusBlockResponse;

      const res = await owner('GET', `/focus/blocks/${id}/summary`);
      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject<Partial<FocusBlockSummaryResponse>>({
        sessions: 2,
        sets: 2,
        volume: (200 + 210) * 5,
      });
    });
  });

  it('GET /focus/blocks/:id/summary reads records across programs up to the block end', async () => {
    const record = (program: string, date: string, weight: number, reps: number) => ({
      userId: USER_OWNER,
      program,
      macrocycleNum: 1,
      workoutNum: 1,
      date: new Date(`${date}T00:00:00.000Z`),
      lift: 'Rope Pushdown',
      setNum: 1,
      weight,
      reps,
    });
    await prisma.liftRecord.createMany({
      data: [
        record(PROGRAM, '2026-09-20', 40, 12),
        record('leangains', '2026-10-31', 45, 12),
        record(PROGRAM, '2026-11-01', 60, 12),
        { ...record(PROGRAM, '2026-10-10', 999, 1), userId: USER_OTHER },
      ],
    });
    const res = await owner('GET', `/focus/blocks/${blockId}/summary`);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual<FocusBlockSummaryResponse>({
      blockId,
      rangeStart: '2026-10-01',
      rangeEnd: '2026-10-31',
      sessions: 1,
      sets: 1,
      volume: 45 * 12,
      prs: [{ lift: 'Rope Pushdown', weight: 45, reps: 12, previousWeight: 40, previousReps: 12 }],
    });
  });

  it("GET /focus records a double block's last session under the restricted role, and progresses from it (#1221)", async () => {
    const set = (date: string, weight: number, reps: number, setNum: number, userId = USER_OWNER) => ({
      userId,
      program: PROGRAM,
      macrocycleNum: 1,
      workoutNum: 2,
      date: new Date(`${date}T00:00:00.000Z`),
      lift: 'Cable Curl',
      setNum,
      weight,
      reps,
    });
    await prisma.liftRecord.createMany({
      data: [
        set('2026-10-20', 25, 12, 1),
        set('2026-10-20', 25, 12, 2),
        set('2026-10-20', 25, 13, 3),
        // Another user's later session must not reach this user's block.
        set('2026-10-22', 25, 5, 1, USER_OTHER),
      ],
    });
    const created = await owner(
      'POST',
      `/focus/blocks?today=${TODAY}`,
      blockBody({ area: 'Biceps', series: 'cable-curl', pool: [entry('Cable Curl')] }),
    );
    expect(created.statusCode).toBe(201);
    const { id } = created.json() as FocusBlockResponse;
    const spec = (await owner('GET', `/programs/${PROGRAM}/spec`)).json() as { week: number; offset: number; increment: number }[];
    const increment = spec.find((row) => row.week === 1 && row.offset === 0)?.increment ?? NaN;
    expect(increment).toBeGreaterThan(0);

    const res = await owner('GET', `/programs/${PROGRAM}/workouts/1/focus?today=${TODAY}`);
    expect(res.statusCode).toBe(200);
    const group = (res.json() as FocusDayPlanResponse).groups.find((g) => g.block.id === id);
    expect(group?.items[0]?.prescription).toMatchObject({ weight: 25 + increment, lastReps: [12, 12, 13], progressed: true });

    const row = await prisma.focusBlock.findUnique({ where: { id } });
    expect(row?.pool).toEqual([entry('Cable Curl', { weight: 25, lastReps: [12, 12, 13], lastDate: '2026-10-20' })]);
  });

  // #1230: two requests that each write a block's pool, run at once. An HTTP request can't be
  // paused between its read and its write, so another transaction holds the block's row while
  // both requests are sent, in a fixed order, and lets go once both are waiting on it. Each
  // request must read the pool it writes from under the lock: one that read it before waiting
  // writes back a pool missing the other request's change.
  describe('concurrent pool writes (#1230)', () => {
    const lifter = as(USER_RACE);

    /** Holds `id`'s row lock in a transaction of its own, until `release`. */
    async function holdRow(id: string): Promise<{ pid: number; release: () => Promise<void> }> {
      const client = new Client({ connectionString: OWNER_URL });
      await client.connect();
      await client.query('BEGIN');
      const { rows } = await client.query<{ pid: number }>('SELECT pg_backend_pid() AS pid');
      await client.query('SELECT "id" FROM "focus_block" WHERE "id" = $1 FOR UPDATE', [id]);
      return {
        pid: rows[0]?.pid ?? NaN,
        release: async () => {
          await client.query('ROLLBACK');
          await client.end();
        },
      };
    }

    /**
     * Waits until `count` sessions are queued, directly or behind another waiter, on a lock the
     * session `pid` holds. Counted from `pid`, so other suites' lock waits on the shared
     * database don't count.
     */
    async function waitForWaiters(pid: number, count: number): Promise<void> {
      const deadline = Date.now() + 15_000;
      for (;;) {
        const rows = await prisma.$queryRaw<{ waiting: bigint }[]>`
          WITH RECURSIVE behind(pid) AS (
            SELECT ${pid}::int
            UNION
            SELECT activity.pid FROM pg_stat_activity activity
            JOIN behind ON behind.pid = ANY(pg_blocking_pids(activity.pid))
          )
          SELECT count(*) - 1 AS waiting FROM behind`;
        if (Number(rows[0]?.waiting ?? 0) >= count) return;
        if (Date.now() > deadline) throw new Error(`fewer than ${count} requests waited on the held row`);
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
    }

    /** Sends `first`, then `second` once `first` waits on the held row, and releases it. */
    async function sendWhileHeld(
      id: string,
      first: () => ReturnType<typeof lifter>,
      second: () => ReturnType<typeof lifter>,
    ) {
      const held = await holdRow(id);
      const sent = (async () => {
        const a = first();
        await waitForWaiters(held.pid, 1);
        const b = second();
        await waitForWaiters(held.pid, 2);
        return [a, b] as const;
      })();
      const [a, b] = await sent.finally(held.release);
      return Promise.all([a, b]);
    }

    afterEach(async () => {
      // A stored percent_wave row would fail the migration test's re-added CHECK.
      await prisma.focusBlock.deleteMany({ where: { userId: USER_RACE } });
      await prisma.liftRecord.deleteMany({ where: { userId: USER_RACE } });
    });

    it("keeps a setup edit to one entry and a plan read's recorded session on another", async () => {
      await prisma.liftRecord.createMany({
        data: [1, 2].map((setNum) => ({
          userId: USER_RACE,
          program: PROGRAM,
          macrocycleNum: 1,
          workoutNum: 2,
          date: new Date('2026-10-20T00:00:00.000Z'),
          lift: 'Cable Curl',
          setNum,
          weight: 25,
          reps: 12,
        })),
      });
      const pool = [entry('Cable Curl'), entry('Hammer Curl', { weight: 20 })];
      const created = await lifter('POST', `/focus/blocks?today=${TODAY}`, blockBody({ series: 'race-double', pool }));
      expect(created.statusCode).toBe(201);
      const { id } = created.json() as FocusBlockResponse;

      // The setup page sends the pool it loaded, with Hammer Curl's weight changed.
      const edit = [entry('Cable Curl'), entry('Hammer Curl', { weight: 30 })];
      const [patched, planned] = await sendWhileHeld(
        id,
        () => lifter('PATCH', `/focus/blocks/${id}?today=${TODAY}`, { pool: edit }),
        () => lifter('GET', `/programs/${PROGRAM}/workouts/1/focus?today=${TODAY}`),
      );
      expect(patched.statusCode).toBe(200);
      expect(planned.statusCode).toBe(200);

      const row = await prisma.focusBlock.findUnique({ where: { id } });
      expect(row?.pool).toEqual([
        entry('Cable Curl', { weight: 25, lastReps: [12, 12], lastDate: '2026-10-20' }),
        entry('Hammer Curl', { weight: 30 }),
      ]);
    });

    it("keeps an edit to the queued successor and the block's training-max change carried into it", async () => {
      const wave = (lift: string, trainingMax: number) => entry(lift, { trainingMax });
      const block = (await lifter(
        'POST',
        `/focus/blocks?today=${TODAY}`,
        blockBody({ series: 'race-wave', progression: 'percent_wave', pool: [wave('Barbell Curl', 100), wave('Hammer Curl', 50)] }),
      )).json() as FocusBlockResponse;
      // Queued by hand in the series, so it's the block's successor (ADR-039, decision 4).
      const successor = await lifter(
        'POST',
        `/focus/blocks?today=${TODAY}`,
        blockBody({
          series: 'race-wave',
          start: '2026-11-01',
          progression: 'percent_wave',
          pool: [wave('Barbell Curl', 105), wave('Hammer Curl', 55)],
        }),
      );
      expect(successor.statusCode).toBe(201);
      const { id } = successor.json() as FocusBlockResponse;

      const [edited, raised] = await sendWhileHeld(
        id,
        // The lifter's own edit to the successor's Hammer Curl max.
        () => lifter('PATCH', `/focus/blocks/${id}?today=${TODAY}`, { pool: [wave('Barbell Curl', 105), wave('Hammer Curl', 60)] }),
        // The block's Barbell Curl max up 10, which carries into the successor.
        () => lifter('PATCH', `/focus/blocks/${block.id}?today=${TODAY}`, { pool: [wave('Barbell Curl', 110), wave('Hammer Curl', 50)] }),
      );
      expect(edited.statusCode).toBe(200);
      expect(raised.statusCode).toBe(200);

      const row = await prisma.focusBlock.findUnique({ where: { id } });
      expect(row?.pool).toEqual([wave('Barbell Curl', 115), wave('Hammer Curl', 60)]);
    });

    // #1287 (ADR-039, Amendment 7): the lock can't see a page's stale copy, but its version can.
    it("409s a successor save sent with the version it had before the block's training max carried in", async () => {
      const wave = (lift: string, trainingMax: number, sets = 3) => entry(lift, { trainingMax, sets });
      const block = (await lifter(
        'POST',
        `/focus/blocks?today=${TODAY}`,
        blockBody({ series: 'stale-wave', progression: 'percent_wave', pool: [wave('Barbell Curl', 100)] }),
      )).json() as FocusBlockResponse;
      const loaded = (await lifter(
        'POST',
        `/focus/blocks?today=${TODAY}`,
        blockBody({ series: 'stale-wave', start: '2026-11-01', progression: 'percent_wave', pool: [wave('Barbell Curl', 105)] }),
      )).json() as FocusBlockResponse;
      expect(loaded.version).toBe(1);

      const raised = await lifter('PATCH', `/focus/blocks/${block.id}?today=${TODAY}`, { pool: [wave('Barbell Curl', 110)] });
      expect(raised.statusCode).toBe(200);
      const carried = await prisma.focusBlock.findUnique({ where: { id: loaded.id } });
      expect(carried).toMatchObject({ version: 2, pool: [wave('Barbell Curl', 115)] });

      const stale = await lifter('PATCH', `/focus/blocks/${loaded.id}?today=${TODAY}`, {
        pool: [wave('Barbell Curl', 105, 5)],
        version: loaded.version,
      });
      expect(stale.statusCode).toBe(409);
      expect(stale.json()).toMatchObject({ code: FOCUS_BLOCK_STALE_CODE });
      expect(await prisma.focusBlock.findUnique({ where: { id: loaded.id } })).toEqual(carried);
    });
  });

  // ADR-039, Amendment 6 (#1226): a date edit to a block moves its stored queued successor.
  describe('a date edit with a queued successor (#1226)', () => {
    const lifter = as(USER_DATES);
    const patch = (id: string, body: unknown) => lifter('PATCH', `/focus/blocks/${id}?today=${TODAY}`, body);
    const row = (id: string) => prisma.focusBlock.findUnique({ where: { id } });
    const day = (date: Date | undefined) => date?.toISOString().slice(0, 10);

    /** An active October auto-roll block, and the successor the blocks read stores for it. */
    async function octoberWithSuccessor() {
      const october = (
        await lifter('POST', `/focus/blocks?today=${TODAY}`, blockBody({ area: 'Core', onEnd: 'autoroll', nextArea: 'Calves' }))
      ).json() as FocusBlockResponse;
      expect((await lifter('GET', `/focus/blocks?today=${TODAY}`)).statusCode).toBe(200);
      const successor = await prisma.focusBlock.findFirst({
        where: { userId: USER_DATES, series: october.series, start: new Date('2026-11-01') },
      });
      if (!successor) throw new Error('the read stored no successor');
      return { october, successor };
    }

    afterEach(async () => {
      await prisma.focusBlock.deleteMany({ where: { userId: USER_DATES } });
    });

    it('lengthening the block moves the successor to start after it, with the new period', async () => {
      const { october, successor } = await octoberWithSuccessor();
      expect(successor).toMatchObject({ period: 'monthly', align: 'calendar' });

      const res = await patch(october.id, { period: 'quarterly' });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({ rangeStart: '2026-10-01', rangeEnd: '2026-12-31' });

      const moved = await row(successor.id);
      expect(day(moved?.start)).toBe('2027-01-01');
      expect(moved).toMatchObject({ period: 'quarterly', align: 'calendar', area: 'Calves' });
      // The moved successor still covers the roll, so the next read stores no second one.
      expect((await lifter('GET', `/focus/blocks?today=${TODAY}`)).statusCode).toBe(200);
      expect(await prisma.focusBlock.count({ where: { userId: USER_DATES, series: october.series } })).toBe(2);
    });

    it('refuses with 409, saving nothing, when another block in the series holds the new start', async () => {
      const { october, successor } = await octoberWithSuccessor();
      const january = await lifter(
        'POST',
        `/focus/blocks?today=${TODAY}`,
        blockBody({ area: 'Calves', series: october.series, start: '2027-01-01' }),
      );
      expect(january.statusCode).toBe(201);
      const { id: januaryId } = january.json() as FocusBlockResponse;

      const res = await patch(october.id, { period: 'quarterly' });
      expect(res.statusCode).toBe(409);

      expect(await row(october.id)).toMatchObject({ period: 'monthly' });
      expect(day((await row(successor.id))?.start)).toBe('2026-11-01');
      expect((await row(successor.id))?.period).toBe('monthly');
      expect(day((await row(januaryId))?.start)).toBe('2027-01-01');
    });

    it('moves a follow-on the lifter queued inside the new range, copying no settings', async () => {
      const { october, successor } = await octoberWithSuccessor();
      await prisma.focusBlock.update({ where: { id: successor.id }, data: { start: new Date('2026-11-15'), align: 'custom' } });
      expect((await patch(october.id, { period: 'quarterly' })).statusCode).toBe(200);
      expect(day((await row(successor.id))?.start)).toBe('2027-01-01');
      expect((await row(successor.id))?.period).toBe('monthly');
    });

    it('refuses with 409, saving nothing, a lengthening that would overlap a block queued after the successor', async () => {
      const { october, successor } = await octoberWithSuccessor();
      const december = await lifter(
        'POST',
        `/focus/blocks?today=${TODAY}`,
        blockBody({ area: 'Calves', series: october.series, start: '2026-12-01' }),
      );
      expect(december.statusCode).toBe(201);
      expect((await patch(october.id, { period: 'quarterly' })).statusCode).toBe(409);
      expect(await row(october.id)).toMatchObject({ period: 'monthly' });
      expect(day((await row(successor.id))?.start)).toBe('2026-11-01');
    });

    it("moves the successor first when the block's new start is the successor's old one", async () => {
      const { october, successor } = await octoberWithSuccessor();
      const res = await patch(october.id, { align: 'custom', start: '2026-11-01' });
      expect(res.statusCode).toBe(200);
      expect(day((await row(october.id))?.start)).toBe('2026-11-01');
      expect(await row(successor.id)).toMatchObject({ align: 'custom' });
      expect(day((await row(successor.id))?.start)).toBe('2026-12-01');
    });
  });

  // spec: quality-8, requirement-14
  describe('creates with an Idempotency-Key, under the restricted role (#2404)', () => {
    const keyed = (user: string, key: string) =>
      app.getHttpAdapter().getInstance().inject({
        method: 'POST',
        url: `/focus/blocks?today=${TODAY}`,
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${user}`,
          [IDEMPOTENCY_KEY_HEADER]: key,
        },
        payload: JSON.stringify(blockBody()),
      });
    const storedIds = async (userId: string) =>
      (await prisma.focusBlock.findMany({ where: { userId }, select: { id: true } })).map((row) => row.id);

    beforeEach(async () => {
      const users = { userId: { in: [USER_KEYS, USER_KEYS_OTHER] } };
      await prisma.focusBlock.deleteMany({ where: users });
      await prisma.idempotencyKey.deleteMany({ where: users });
    });

    it('stores one block for two sends of one create at the same moment, as a browser resend makes', async () => {
      const [first, second] = await Promise.all([keyed(USER_KEYS, 'key-1'), keyed(USER_KEYS, 'key-1')]);
      expect([first.statusCode, second.statusCode]).toEqual([201, 201]);
      expect(second.json()).toEqual(first.json());
      expect(await storedIds(USER_KEYS)).toEqual([(first.json() as FocusBlockResponse).id]);
    });

    it('stores two blocks for the same create with two keys', async () => {
      expect((await keyed(USER_KEYS, 'key-1')).statusCode).toBe(201);
      expect((await keyed(USER_KEYS, 'key-2')).statusCode).toBe(201);
      expect(await storedIds(USER_KEYS)).toHaveLength(2);
    });

    it("stores a block of its own for another user's create with the same key", async () => {
      const mine = (await keyed(USER_KEYS, 'key-1')).json() as FocusBlockResponse;
      const theirs = (await keyed(USER_KEYS_OTHER, 'key-1')).json() as FocusBlockResponse;
      expect(theirs.id).not.toBe(mine.id);
      expect(await storedIds(USER_KEYS)).toEqual([mine.id]);
      expect(await storedIds(USER_KEYS_OTHER)).toEqual([theirs.id]);
    });
  });
});
