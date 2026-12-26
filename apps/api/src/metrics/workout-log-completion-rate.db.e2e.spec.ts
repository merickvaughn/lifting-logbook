// Real-Postgres check of the PRD's workout log completion rate query (#2652), and of the
// lift_record."createdAt" column it reads. Postgres is provisioned by jest.global-setup.js. `owner`
// is the owner connection, a superuser, which row-level security never filters. The second test
// runs the query as a role like the production migrator (no superuser, no BYPASSRLS, a member of
// the tables' owner), which FORCE ROW LEVEL SECURITY binds, with the statements the runbook gives.
// Everything is created in a transaction that always rolls back.
// spec: quality-5
import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import { Prisma, PrismaClient } from '@prisma/client';
import { PrismaLiftRecordRepository } from '../adapters/prisma/lift-record.repository';
import { PrismaTrainingDataRepository } from '../adapters/prisma/training-data.repository';
import { TRAINING_TABLES, TrainingData } from '../ports/ITrainingDataRepository';

// See programs.db.e2e.spec.ts (#567): headroom for a contended full-suite Windows run.
const DB_E2E_HOOK_TIMEOUT_MS = 30_000;

const USER = 'db-e2e-completion-rate';
const PROGRAM = 'rpt';
const PROBE = 'completion_rate_migrator_probe';

const REPO_ROOT = join(__dirname, '../../../..');
const QUERY = readFileSync(join(REPO_ROOT, 'apps/api/metrics/workout-log-completion-rate.sql'), 'utf8');
const RUNBOOK = readFileSync(join(REPO_ROOT, 'docs/runbooks/prd-metrics.md'), 'utf8');

const OWNER_DATABASE_URL = process.env.LIFTING_TC_OWNER_DATABASE_URL;
const describeOrSkip = OWNER_DATABASE_URL ? describe : describe.skip;

interface Rate {
  planned: number;
  logged_within_24h: number;
  percent: number | null;
}

/** The query as psql runs it with `-v from=... -v to=...`. */
function withWindow(from: string, to: string): string {
  const sql = QUERY.split(":'from'").join(`'${from}'`).split(":'to'").join(`'${to}'`);
  expect(sql).not.toContain(":'");
  return sql;
}

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

class Rollback extends Error {}

/** Runs `body` in a transaction that always rolls back; an assertion failure surfaces as itself. */
async function inRolledBackTransaction(
  owner: PrismaClient,
  body: (tx: Prisma.TransactionClient) => Promise<void>,
): Promise<void> {
  try {
    await owner.$transaction(
      async (tx) => {
        await body(tx);
        throw new Rollback();
      },
      { timeout: DB_E2E_HOOK_TIMEOUT_MS },
    );
  } catch (err) {
    if (err instanceof Rollback) return;
    throw err;
  }
  throw new Error('the test transaction committed');
}

/**
 * One macrocycle, ended 2026-01-25, with a planned workout for each case the query decides. In the
 * window 2026-01-01 to 2026-01-31, five count as planned (on time, late, unlogged, moved, re-dated
 * after a miss) and two of those as logged within 24 hours (on time, moved).
 */
async function seed(tx: Prisma.TransactionClient): Promise<void> {
  await tx.macrocycle.create({
    data: {
      userId: USER, program: PROGRAM, macrocycleNum: 1,
      startDate: day('2026-01-01'), endDate: day('2026-01-25'), status: 'abandoned', origin: 'live',
    },
  });
  const plan = (workoutNum: number, scheduledDate: string, firstDueDate?: string) =>
    tx.macrocycleScheduledWorkout.create({
      data: {
        userId: USER, program: PROGRAM, macrocycleNum: 1, workoutNum, weekNum: 1, scheduledDate: day(scheduledDate),
        ...(firstDueDate && { firstDueDate: day(firstDueDate) }),
      },
    });
  const set = (workoutNum: number, date: string, createdAt: Date | null, setNum = 1) =>
    tx.liftRecord.create({
      data: {
        userId: USER, program: PROGRAM, macrocycleNum: 1, workoutNum, date: day(date),
        lift: 'squat', setNum, weight: 225, reps: 5, createdAt,
      },
    });

  // 1. On time: first saved the evening after its planned day.
  await plan(1, '2026-01-05');
  await set(1, '2026-01-05', new Date('2026-01-06T20:00:00.000Z'));
  await set(1, '2026-01-05', new Date('2026-01-09T09:00:00.000Z'), 2);
  // 2. Late: first saved exactly when the day after its planned day ended.
  await plan(2, '2026-01-07');
  await set(2, '2026-01-07', new Date('2026-01-09T00:00:00.000Z'));
  // 3. Planned and never logged.
  await plan(3, '2026-01-09');
  // 4. Skipped: not planned any more.
  await plan(4, '2026-01-11');
  await tx.workoutSkipOverride.create({ data: { userId: USER, program: PROGRAM, macrocycleNum: 1, workoutNum: 4 } });
  // 5. Moved to 2026-01-20 and logged the next day: on time for the day it moved to.
  await plan(5, '2026-01-13');
  await tx.workoutDateOverride.create({
    data: { userId: USER, program: PROGRAM, macrocycleNum: 1, workoutNum: 5, newDate: day('2026-01-20') },
  });
  await set(5, '2026-01-20', new Date('2026-01-21T10:00:00.000Z'));
  // 6. Untimed: a set saved before the column existed, so when it was logged is unknown.
  await plan(6, '2026-01-15');
  await set(6, '2026-01-15', null);
  await set(6, '2026-01-15', new Date('2026-01-15T18:00:00.000Z'), 2);
  // 7. Planned after the macrocycle ended.
  await plan(7, '2026-01-28');
  // 8. Outside the window.
  await plan(8, '2026-02-10');
  await set(8, '2026-02-10', new Date('2026-02-10T18:00:00.000Z'));
  // 9. Missed on 2026-01-17, then re-dated to 2026-02-03, past the window and the macrocycle's end,
  //    and logged that day (#2840): it counts on the day it fell due, as planned and not logged.
  await plan(9, '2026-02-03', '2026-01-17');
  await set(9, '2026-02-03', new Date('2026-02-03T18:00:00.000Z'));
}

describeOrSkip('the workout log completion rate (#2652)', () => {
  let owner: PrismaClient;

  beforeAll(() => {
    owner = new PrismaClient({ datasources: { db: { url: OWNER_DATABASE_URL ?? '' } } });
  });

  afterAll(async () => {
    await owner?.$disconnect();
  }, DB_E2E_HOOK_TIMEOUT_MS);

  it('stamps a new set with when it was saved, in UTC whatever the session time zone, and an edit keeps it', async () => {
    await inRolledBackTransaction(owner, async (tx) => {
      // The column has no time zone, so a database default would store the session's local time.
      await tx.$executeRawUnsafe(`SET LOCAL TIME ZONE 'America/New_York'`);
      const [{ now }] = await tx.$queryRaw<{ now: Date }[]>`SELECT now() AT TIME ZONE 'UTC' AS now`;
      const saved = await tx.liftRecord.create({
        data: { userId: USER, program: PROGRAM, macrocycleNum: 1, workoutNum: 1, date: day('2026-01-05'), lift: 'squat', setNum: 1, weight: 225, reps: 5 },
      });
      expect(saved.createdAt).not.toBeNull();
      expect(Math.abs((saved.createdAt?.getTime() ?? 0) - now.getTime())).toBeLessThan(60_000);
      const edited = await tx.liftRecord.update({ where: { id: saved.id }, data: { reps: 6 } });
      expect(edited.createdAt).toEqual(saved.createdAt);
    });
  }, DB_E2E_HOOK_TIMEOUT_MS * 2);

  it('stores an imported set, and a set restored from a snapshot taken before the column, with no save time', async () => {
    await inRolledBackTransaction(owner, async (tx) => {
      const db = tx as unknown as PrismaClient;
      const set = (workoutNum: number) => ({
        program: PROGRAM, macrocycleNum: 1, workoutNum, date: day('2026-01-05'), lift: 'squat', setNum: 1, weight: 225, reps: 5, notes: '',
      });
      const records = new PrismaLiftRecordRepository(db, USER);
      await records.appendLiftRecords(PROGRAM, [set(1)], { imported: true });
      await records.appendLiftRecords(PROGRAM, [set(2)]);

      const saved = new Date('2026-01-06T20:00:00.000Z');
      const empty = Object.fromEntries(TRAINING_TABLES.map((t) => [t, []])) as unknown as TrainingData;
      await new PrismaTrainingDataRepository(db, USER).insertMissing({
        ...empty,
        liftRecords: [{ ...set(3), userId: USER }, { ...set(4), userId: USER, createdAt: saved }],
      });

      const rows = await tx.liftRecord.findMany({ where: { userId: USER }, orderBy: { workoutNum: 'asc' } });
      expect(rows.map((r) => [r.workoutNum, r.createdAt === null])).toEqual([[1, true], [2, false], [3, true], [4, false]]);
      expect(rows[3].createdAt).toEqual(saved);
    });
  }, DB_E2E_HOOK_TIMEOUT_MS * 2);

  it('counts the planned workouts and those logged within 24 hours, with no user column', async () => {
    await inRolledBackTransaction(owner, async (tx) => {
      await seed(tx);
      const rows = await tx.$queryRawUnsafe<Rate[]>(withWindow('2026-01-01', '2026-01-31'));
      expect(rows).toEqual([{ planned: 5, logged_within_24h: 2, percent: 40 }]);
    });
  }, DB_E2E_HOOK_TIMEOUT_MS * 2);

  it('stops the window two days before today', async () => {
    await inRolledBackTransaction(owner, async (tx) => {
      const [{ today }] = await tx.$queryRaw<{ today: string }[]>`
        SELECT to_char((now() AT TIME ZONE 'UTC')::date, 'YYYY-MM-DD') AS today`;
      const yesterday = new Date(day(today).getTime() - 86_400_000);
      await tx.macrocycleScheduledWorkout.create({
        data: { userId: USER, program: PROGRAM, macrocycleNum: 1, workoutNum: 1, weekNum: 1, scheduledDate: yesterday },
      });
      const rows = await tx.$queryRawUnsafe<Rate[]>(withWindow('2026-01-01', today));
      expect(rows).toEqual([{ planned: 0, logged_within_24h: 0, percent: null }]);
    });
  }, DB_E2E_HOOK_TIMEOUT_MS * 2);

  it("sees every lifter as the migrator only with the runbook's FORCE switch", async () => {
    // The runbook must switch exactly the tables the query reads.
    const tables = [...RUNBOOK.matchAll(/ALTER TABLE (\w+) NO FORCE ROW LEVEL SECURITY/g)].map((m) => m[1]).sort();
    const ctes = new Set([...QUERY.matchAll(/\b([a-z_]+) AS \(/g)].map((m) => m[1]));
    const read = [...new Set([...QUERY.matchAll(/\b(?:FROM|JOIN)\s+([a-z_]+)/g)].map((m) => m[1]))]
      .filter((name) => !ctes.has(name))
      .sort();
    expect(read).toHaveLength(5);
    expect(tables).toEqual(read);

    await inRolledBackTransaction(owner, async (tx) => {
      await seed(tx);
      const [{ tableowner }] = await tx.$queryRaw<{ tableowner: string }[]>`
        SELECT tableowner FROM pg_tables WHERE schemaname = current_schema() AND tablename = 'lift_record'`;
      await tx.$executeRawUnsafe(`CREATE ROLE "${PROBE}" NOSUPERUSER NOBYPASSRLS NOLOGIN`);
      await tx.$executeRawUnsafe(`GRANT "${tableowner}" TO "${PROBE}"`);
      await tx.$executeRawUnsafe(`SET LOCAL ROLE "${PROBE}"`);

      const query = withWindow('2026-01-01', '2026-01-31');
      expect(await tx.$queryRawUnsafe<Rate[]>(query)).toEqual([{ planned: 0, logged_within_24h: 0, percent: null }]);

      for (const table of tables) await tx.$executeRawUnsafe(`ALTER TABLE ${table} NO FORCE ROW LEVEL SECURITY`);
      expect(await tx.$queryRawUnsafe<Rate[]>(query)).toEqual([{ planned: 5, logged_within_24h: 2, percent: 40 }]);
    });
  }, DB_E2E_HOOK_TIMEOUT_MS * 2);
});
