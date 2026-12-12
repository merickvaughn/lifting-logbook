// Real-Postgres test of 20261211120000_body_fat_method (#2071) and its down.sql. Postgres is
// provisioned by jest.global-setup.js. The migration already ran on the test database, so the test
// runs down.sql, seeds body fat as the old revision stored it, and runs the migration again as a
// role like the migrate job's: the tables' owner, neither superuser nor BYPASSRLS, which FORCE ROW
// LEVEL SECURITY binds (#1236). Everything runs in one transaction that always rolls back.
import 'reflect-metadata';
import { Prisma, PrismaClient } from '@prisma/client';
import { migrationStatements } from '../testing/migration-statements';

// See programs.db.e2e.spec.ts (#567): headroom for a contended full-suite Windows run.
const DB_E2E_HOOK_TIMEOUT_MS = 30_000;

const USER = 'db-e2e-body-fat-method';
const OWNER_DATABASE_URL = process.env.LIFTING_TC_OWNER_DATABASE_URL;
const describeOrSkip = OWNER_DATABASE_URL ? describe : describe.skip;

const PROBE = 'body_fat_method_migrator_probe';
const MIGRATION = '20261211120000_body_fat_method';

class Rollback extends Error {}

describeOrSkip('20261211120000_body_fat_method (#2071)', () => {
  let owner: PrismaClient;

  beforeAll(() => {
    owner = new PrismaClient({ datasources: { db: { url: OWNER_DATABASE_URL ?? '' } } });
  });
  afterAll(async () => {
    await owner.$disconnect();
  });

  it('marks existing body fat not_recorded, keys readings by method, refuses calculated methods, and down.sql keeps the newest', async () => {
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
            WHERE schemaname = current_schema() AND tablename IN ('body_measurement', 'user_settings')`;
          await tx.$executeRawUnsafe(`CREATE ROLE "${PROBE}" NOSUPERUSER NOBYPASSRLS NOLOGIN`);
          for (const { tableowner } of owners) await tx.$executeRawUnsafe(`GRANT "${tableowner}" TO "${PROBE}"`);

          await run('down.sql');
          const insert = (id: string, kind: string, value: number, unit: string) =>
            tx.$executeRaw`INSERT INTO "body_measurement" ("id", "userId", "date", "kind", "side", "value", "unit")
              VALUES (${id}, ${USER}, '2026-05-01'::date, ${kind}, 'none', ${value}, ${unit})`;
          await insert('bfm-fat', 'body_fat', 18, '%');
          await insert('bfm-chest', 'chest', 41, 'in');

          await run('migration.sql');

          const rows = async () =>
            (await tx.$queryRaw<{ id: string; method: string }[]>`
              SELECT "id", "method" FROM "body_measurement" WHERE "userId" = ${USER} ORDER BY "id"`).map(
              ({ id, method }) => [id, method],
            );
          expect(await rows()).toEqual([
            ['bfm-chest', 'none'],
            ['bfm-fat', 'not_recorded'],
          ]);
          const forced = await tx.$queryRaw<{ f: boolean }[]>`
            SELECT relforcerowsecurity AS f FROM pg_class
            WHERE relnamespace = current_schema()::regnamespace AND relname = 'body_measurement'`;
          expect(forced[0]?.f).toBe(true);

          // A second method on the date is a new row; the CHECK refuses what the API never stores.
          // Each refusal runs in a savepoint, since a failed statement aborts the transaction.
          const refused = async (sql: Prisma.Sql) => {
            await tx.$executeRawUnsafe('SAVEPOINT attempt');
            await expect(tx.$executeRaw(sql)).rejects.toThrow();
            await tx.$executeRawUnsafe('ROLLBACK TO SAVEPOINT attempt');
          };
          await tx.$executeRaw`INSERT INTO "body_measurement" ("id", "userId", "date", "kind", "side", "method", "value", "unit", "createdAt")
            VALUES ('bfm-dexa', ${USER}, '2026-05-01'::date, 'body_fat', 'none', 'dexa', 17, '%', now() + interval '1 minute')`;
          await refused(Prisma.sql`INSERT INTO "body_measurement" ("id", "userId", "date", "kind", "side", "method", "value", "unit")
            VALUES ('bfm-dup', ${USER}, '2026-05-01'::date, 'body_fat', 'none', 'dexa', 16, '%')`);
          await refused(Prisma.sql`INSERT INTO "body_measurement" ("id", "userId", "date", "kind", "side", "method", "value", "unit")
            VALUES ('bfm-navy', ${USER}, '2026-05-02'::date, 'body_fat', 'none', 'us_navy', 16, '%')`);
          await refused(Prisma.sql`INSERT INTO "body_measurement" ("id", "userId", "date", "kind", "side", "method", "value", "unit")
            VALUES ('bfm-chest-m', ${USER}, '2026-05-02'::date, 'chest', 'none', 'dexa', 40, 'in')`);
          await refused(Prisma.sql`INSERT INTO "body_measurement" ("id", "userId", "date", "kind", "side", "value", "unit")
            VALUES ('bfm-fat-none', ${USER}, '2026-05-02'::date, 'body_fat', 'none', 16, '%')`);
          await tx.$executeRaw`INSERT INTO "user_settings" ("userId", "bodyFatFormula") VALUES (${USER}, 'male')`;
          await refused(Prisma.sql`UPDATE "user_settings" SET "bodyFatFormula" = 'other' WHERE "userId" = ${USER}`);

          // down.sql keeps the newest body-fat row for the date and drops the column and the setting.
          await run('down.sql');
          const restored = await tx.$queryRaw<{ id: string }[]>`
            SELECT "id" FROM "body_measurement" WHERE "userId" = ${USER} ORDER BY "id"`;
          expect(restored.map((r) => r.id)).toEqual(['bfm-chest', 'bfm-dexa']);
          const columns = await tx.$queryRaw<{ column_name: string }[]>`
            SELECT column_name FROM information_schema.columns
            WHERE table_schema = current_schema() AND column_name IN ('method', 'bodyFatFormula')
              AND table_name IN ('body_measurement', 'user_settings')`;
          expect(columns).toEqual([]);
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
