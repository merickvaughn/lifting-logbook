// Real-Postgres test of 20261222120000_macrocycle_length_weeks (#2675) and its down.sql. As in
// focus-macrocycle-migration.db.e2e.spec.ts: the migration already ran on the test database, so the
// test runs down.sql and the migration again as a role like the migrate job's (the table's owner,
// neither superuser nor BYPASSRLS), in one transaction that always rolls back.
import 'reflect-metadata';
import { PrismaClient } from '@prisma/client';
import { migrationStatements } from '../testing/migration-statements';

// See programs.db.e2e.spec.ts (#567): headroom for a contended full-suite Windows run.
const DB_E2E_HOOK_TIMEOUT_MS = 30_000;

const USER = 'db-e2e-macrocycle-length';
const OWNER_DATABASE_URL = process.env.LIFTING_TC_OWNER_DATABASE_URL;
const describeOrSkip = OWNER_DATABASE_URL ? describe : describe.skip;

const PROBE = 'macrocycle_length_migrator_probe';
const MIGRATION = '20261222120000_macrocycle_length_weeks';

class Rollback extends Error {}

describeOrSkip('20261222120000_macrocycle_length_weeks (#2675)', () => {
  let owner: PrismaClient;

  beforeAll(() => {
    owner = new PrismaClient({ datasources: { db: { url: OWNER_DATABASE_URL ?? '' } } });
  });
  afterAll(async () => {
    await owner.$disconnect();
  });

  it('leaves existing macrocycles at their program length, bounds a chosen one, and reverses', async () => {
    try {
      await owner.$transaction(
        async (tx) => {
          const run = async (file: 'migration.sql' | 'down.sql') => {
            await tx.$executeRawUnsafe(`SET LOCAL ROLE "${PROBE}"`);
            for (const statement of migrationStatements(MIGRATION, file)) await tx.$executeRawUnsafe(statement);
            await tx.$executeRawUnsafe('RESET ROLE');
          };
          // Each refusal runs in a savepoint, since a failed statement aborts the transaction.
          const refused = async (attempt: () => Promise<unknown>) => {
            await tx.$executeRawUnsafe('SAVEPOINT attempt');
            await expect(attempt()).rejects.toThrow();
            await tx.$executeRawUnsafe('ROLLBACK TO SAVEPOINT attempt');
          };
          const insertOld = (id: string, num: number) =>
            tx.$executeRaw`INSERT INTO "macrocycle" ("id", "userId", "program", "macrocycleNum", "startDate", "status", "origin")
              VALUES (${id}, ${USER}, '5-3-1', ${num}, '2026-12-07'::date, 'in-progress', 'live')`;
          const insert = (id: string, num: number, lengthWeeks: number) =>
            tx.$executeRaw`INSERT INTO "macrocycle" ("id", "userId", "program", "macrocycleNum", "startDate", "status", "origin", "lengthWeeks")
              VALUES (${id}, ${USER}, '5-3-1', ${num}, '2026-12-07'::date, 'in-progress', 'live', ${lengthWeeks})`;
          const hasColumn = async () =>
            (
              await tx.$queryRaw<{ n: bigint }[]>`
                SELECT count(*) AS n FROM information_schema.columns
                WHERE table_schema = current_schema() AND table_name = 'macrocycle' AND column_name = 'lengthWeeks'`
            )[0]?.n === 1n;
          const owners = await tx.$queryRaw<{ tableowner: string }[]>`
            SELECT DISTINCT tableowner FROM pg_tables
            WHERE schemaname = current_schema() AND tablename = 'macrocycle'`;
          await tx.$executeRawUnsafe(`CREATE ROLE "${PROBE}" NOSUPERUSER NOBYPASSRLS NOLOGIN`);
          for (const { tableowner } of owners) await tx.$executeRawUnsafe(`GRANT "${tableowner}" TO "${PROBE}"`);

          // Before: no column; a macrocycle from then comes through the migration at null.
          await run('down.sql');
          expect(await hasColumn()).toBe(false);
          await insertOld('ml-old', 1);

          await run('migration.sql');

          expect(await hasColumn()).toBe(true);
          const old = await tx.$queryRaw<{ lengthWeeks: number | null }[]>`
            SELECT "lengthWeeks" FROM "macrocycle" WHERE "id" = 'ml-old'`;
          expect(old).toEqual([{ lengthWeeks: null }]);

          // 1 to 52 weeks.
          await insert('ml-6', 2, 6);
          await insert('ml-52', 3, 52);
          await refused(() => insert('ml-0', 4, 0));
          await refused(() => insert('ml-53', 4, 53));

          // down.sql drops the column, chosen lengths and all.
          await run('down.sql');
          expect(await hasColumn()).toBe(false);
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
});
