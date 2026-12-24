// Real-Postgres test of 20261223130000_add_workout_end_mark (#2850) and its down.sql. Postgres is
// provisioned by jest.global-setup.js. The migration already ran on the test database, so the test
// runs down.sql, seeds sets as the old revision stored them, and runs the migration again as a
// role like the migrate job's: the tables' owner, neither superuser nor BYPASSRLS, which FORCE ROW
// LEVEL SECURITY binds (#1236). It then reads the table as the restricted lifting_app role.
// Everything runs in one transaction that always rolls back.
import 'reflect-metadata';
import { PrismaClient } from '@prisma/client';
import { NON_CYCLE_PROGRAM } from '@lifting-logbook/types/values';
import { migrationStatements } from '../testing/migration-statements';

// See programs.db.e2e.spec.ts (#567): headroom for a contended full-suite Windows run.
const DB_E2E_HOOK_TIMEOUT_MS = 30_000;

const USER = 'db-e2e-end-mark';
const OTHER = 'db-e2e-end-mark-other';
const OWNER_DATABASE_URL = process.env.LIFTING_TC_OWNER_DATABASE_URL;
const describeOrSkip = OWNER_DATABASE_URL ? describe : describe.skip;

const PROBE = 'workout_end_mark_migrator_probe';
const MIGRATION = '20261223130000_add_workout_end_mark';
const SECOND_BACKFILL = '20261224150000_backfill_workout_end_mark_again';

class Rollback extends Error {}

describeOrSkip('20261223130000_add_workout_end_mark (#2850)', () => {
  let owner: PrismaClient;

  beforeAll(() => {
    owner = new PrismaClient({ datasources: { db: { url: OWNER_DATABASE_URL ?? '' } } });
  });
  afterAll(async () => {
    await owner.$disconnect();
  });

  it('marks every logged workout ended, under forced row-level security, and down.sql drops the table', async () => {
    try {
      await owner.$transaction(
        async (tx) => {
          const run = async (file: 'migration.sql' | 'down.sql') => {
            await tx.$executeRawUnsafe(`SET LOCAL ROLE "${PROBE}"`);
            for (const statement of migrationStatements(MIGRATION, file)) await tx.$executeRawUnsafe(statement);
            await tx.$executeRawUnsafe('RESET ROLE');
          };
          const owners = await tx.$queryRaw<{ tableowner: string }[]>`
            SELECT DISTINCT tableowner FROM pg_tables
            WHERE schemaname = current_schema() AND tablename IN ('lift_record', 'workout_end_mark')`;
          await tx.$executeRawUnsafe(`CREATE ROLE "${PROBE}" NOSUPERUSER NOBYPASSRLS NOLOGIN`);
          for (const { tableowner } of owners) await tx.$executeRawUnsafe(`GRANT "${tableowner}" TO "${PROBE}"`);

          await run('down.sql');
          // Two sets of workout 1 and one of workout 2 for USER, one set for OTHER; workout 3 has none.
          // USER's non-cycle workout 4 gets no mark: its number is reused once it is deleted.
          const set = (id: string, userId: string, workoutNum: number, setNum: number, program = '5-3-1') =>
            tx.$executeRaw`INSERT INTO "lift_record"
              ("id", "userId", "program", "macrocycleNum", "workoutNum", "date", "lift", "setNum", "weight", "reps")
              VALUES (${id}, ${userId}, ${program}, 1, ${workoutNum}, '2026-01-05'::date, 'Squat', ${setNum}, 225, 5)`;
          await set('em-1', USER, 1, 1);
          await set('em-2', USER, 1, 2);
          await set('em-3', USER, 2, 1);
          await set('em-4', OTHER, 1, 1);
          await set('em-5', USER, 4, 1, NON_CYCLE_PROGRAM);

          await run('migration.sql');

          const marks = await tx.$queryRaw<{ userId: string; workoutNum: number }[]>`
            SELECT "userId", "workoutNum" FROM "workout_end_mark"
            WHERE "userId" IN (${USER}, ${OTHER}) ORDER BY "userId", "workoutNum"`;
          // One mark per logged workout, however many sets it had; none for workout 3 or the
          // non-cycle workout.
          expect(marks.map((m) => [m.userId, m.workoutNum])).toEqual([
            [USER, 1],
            [USER, 2],
            [OTHER, 1],
          ]);

          const forced = await tx.$queryRaw<{ relname: string; f: boolean }[]>`
            SELECT relname, relforcerowsecurity AS f FROM pg_class
            WHERE relnamespace = current_schema()::regnamespace AND relname IN ('lift_record', 'workout_end_mark')
            ORDER BY relname`;
          expect(forced).toEqual([
            { relname: 'lift_record', f: true },
            { relname: 'workout_end_mark', f: true },
          ]);
          const listed = await tx.$queryRaw<{ listed: boolean }[]>`
            SELECT 'workout_end_mark' = ANY("macrocycle_forced_tables"()) AS listed`;
          expect(listed[0]?.listed).toBe(true);

          // The restricted app role sees only the current user's marks.
          await tx.$executeRawUnsafe('SET LOCAL ROLE "lifting_app"');
          await tx.$executeRaw`SELECT set_config('app.current_user_id', ${USER}, true)`;
          const visible = await tx.$queryRaw<{ userId: string }[]>`SELECT DISTINCT "userId" FROM "workout_end_mark"`;
          expect(visible.map((v) => v.userId)).toEqual([USER]);
          await tx.$executeRawUnsafe('RESET ROLE');

          await run('down.sql');
          const table = await tx.$queryRaw<{ n: bigint }[]>`
            SELECT count(*) AS n FROM pg_tables WHERE schemaname = current_schema() AND tablename = 'workout_end_mark'`;
          expect(Number(table[0]?.n)).toBe(0);
          const restored = await tx.$queryRaw<{ listed: boolean }[]>`
            SELECT 'workout_end_mark' = ANY("macrocycle_forced_tables"()) AS listed`;
          expect(restored[0]?.listed).toBe(false);
          throw new Rollback();
        },
        { timeout: DB_E2E_HOOK_TIMEOUT_MS },
      );
    } catch (err) {
      // A failed assertion surfaces as itself, with its diff.
      if (err instanceof Rollback) return;
      throw err;
    }
    throw new Error('the migration transaction committed');
    // Room for the transaction's full timeout, so Jest doesn't abandon it with its locks held.
  }, DB_E2E_HOOK_TIMEOUT_MS * 2);

  // 20261224150000 (#2851): the second backfill, for workouts the old web app logged after the
  // first one ran. It marks those, keeps an existing mark as it was, and leaves FORCE on.
  it('marks the workouts logged since the first backfill and keeps existing marks', async () => {
    try {
      await owner.$transaction(
        async (tx) => {
          const owners = await tx.$queryRaw<{ tableowner: string }[]>`
            SELECT DISTINCT tableowner FROM pg_tables
            WHERE schemaname = current_schema() AND tablename IN ('lift_record', 'workout_end_mark')`;
          await tx.$executeRawUnsafe(`CREATE ROLE "${PROBE}" NOSUPERUSER NOBYPASSRLS NOLOGIN`);
          for (const { tableowner } of owners) await tx.$executeRawUnsafe(`GRANT "${tableowner}" TO "${PROBE}"`);

          const set = (id: string, userId: string, workoutNum: number, program = '5-3-1') =>
            tx.$executeRaw`INSERT INTO "lift_record"
              ("id", "userId", "program", "macrocycleNum", "workoutNum", "date", "lift", "setNum", "weight", "reps")
              VALUES (${id}, ${userId}, ${program}, 1, ${workoutNum}, '2026-01-05'::date, 'Squat', 1, 225, 5)`;
          // Workout 1 was finished before the gap; workout 2 and OTHER's workout 1 were logged in
          // it; the non-cycle workout 4 still gets no mark.
          await set('em2-1', USER, 1);
          await set('em2-2', USER, 2);
          await set('em2-3', OTHER, 1);
          await set('em2-4', USER, 4, NON_CYCLE_PROGRAM);
          await tx.$executeRaw`INSERT INTO "workout_end_mark" ("id", "userId", "program", "macrocycleNum", "workoutNum", "endedAt")
            VALUES ('em2-mark', ${USER}, '5-3-1', 1, 1, '2026-01-05T18:00:00Z'::timestamp)`;

          await tx.$executeRawUnsafe(`SET LOCAL ROLE "${PROBE}"`);
          for (const statement of migrationStatements(SECOND_BACKFILL, 'migration.sql')) await tx.$executeRawUnsafe(statement);
          await tx.$executeRawUnsafe('RESET ROLE');

          const marks = await tx.$queryRaw<{ id: string; userId: string; workoutNum: number; program: string }[]>`
            SELECT "id", "userId", "workoutNum", "program" FROM "workout_end_mark"
            WHERE "userId" IN (${USER}, ${OTHER}) ORDER BY "userId", "workoutNum"`;
          expect(marks.map((m) => [m.userId, m.workoutNum, m.program])).toEqual([
            [USER, 1, '5-3-1'],
            [USER, 2, '5-3-1'],
            [OTHER, 1, '5-3-1'],
          ]);
          // The mark Finish workout wrote is the one kept.
          expect(marks[0]?.id).toBe('em2-mark');

          const forced = await tx.$queryRaw<{ relname: string; f: boolean }[]>`
            SELECT relname, relforcerowsecurity AS f FROM pg_class
            WHERE relnamespace = current_schema()::regnamespace AND relname IN ('lift_record', 'workout_end_mark')
            ORDER BY relname`;
          expect(forced).toEqual([
            { relname: 'lift_record', f: true },
            { relname: 'workout_end_mark', f: true },
          ]);
          throw new Rollback();
        },
        { timeout: DB_E2E_HOOK_TIMEOUT_MS },
      );
    } catch (err) {
      if (err instanceof Rollback) return;
      throw err;
    }
    throw new Error('the migration transaction committed');
  }, DB_E2E_HOOK_TIMEOUT_MS * 2);
});
