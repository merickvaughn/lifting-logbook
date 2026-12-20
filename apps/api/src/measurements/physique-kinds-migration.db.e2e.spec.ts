// Real-Postgres test of 20261213200000_physique_measurement_kinds (#2272) and its down.sql. As in
// body-fat-method-migration.db.e2e.spec.ts: the migration already ran on the test database, so the
// test runs down.sql and the migration again as a role like the migrate job's (the tables' owner,
// neither superuser nor BYPASSRLS), in one transaction that always rolls back.
import 'reflect-metadata';
import { PrismaClient } from '@prisma/client';
import { UNITS_BY_VALUE_TYPE } from '@lifting-logbook/core';
import { migrationStatements } from '../testing/migration-statements';

// See programs.db.e2e.spec.ts (#567): headroom for a contended full-suite Windows run.
const DB_E2E_HOOK_TIMEOUT_MS = 30_000;

const USER = 'db-e2e-physique-kinds';
const OWNER_DATABASE_URL = process.env.LIFTING_TC_OWNER_DATABASE_URL;
const describeOrSkip = OWNER_DATABASE_URL ? describe : describe.skip;

const PROBE = 'physique_kinds_migrator_probe';
const MIGRATION = '20261213200000_physique_measurement_kinds';

class Rollback extends Error {}

describeOrSkip('20261213200000_physique_measurement_kinds (#2272)', () => {
  let owner: PrismaClient;

  beforeAll(() => {
    owner = new PrismaClient({ datasources: { db: { url: OWNER_DATABASE_URL ?? '' } } });
  });
  afterAll(async () => {
    await owner.$disconnect();
  });

  it('allows mm and the mid-thigh distance, and down.sql refuses while a skinfold exists', async () => {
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
          const insertSkinfold = (id: string) =>
            tx.$executeRaw`INSERT INTO "body_measurement" ("id", "userId", "date", "kind", "side", "value", "unit")
              VALUES (${id}, ${USER}, '2026-05-01'::date, 'skinfold_triceps', 'none', 12, 'mm')`;
          const owners = await tx.$queryRaw<{ tableowner: string }[]>`
            SELECT DISTINCT tableowner FROM pg_tables
            WHERE schemaname = current_schema() AND tablename IN ('body_measurement', 'user_settings')`;
          await tx.$executeRawUnsafe(`CREATE ROLE "${PROBE}" NOSUPERUSER NOBYPASSRLS NOLOGIN`);
          for (const { tableowner } of owners) await tx.$executeRawUnsafe(`GRANT "${tableowner}" TO "${PROBE}"`);

          // Before: mm is refused and the setting doesn't exist.
          await run('down.sql');
          await refused(() => insertSkinfold('pk-before'));

          await run('migration.sql');

          // The CHECK lists exactly the catalog's units.
          const check = await tx.$queryRaw<{ def: string }[]>`
            SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conname = 'body_measurement_unit_check'`;
          const listed = [...(check[0]?.def ?? '').matchAll(/'([^']+)'/g)].map((m) => m[1]).sort();
          expect(listed).toEqual(Object.values(UNITS_BY_VALUE_TYPE).flat().sort());

          await insertSkinfold('pk-skinfold');
          await tx.$executeRaw`INSERT INTO "user_settings" ("userId", "midThighDistanceCm") VALUES (${USER}, 15)`;
          await refused(() => tx.$executeRaw`UPDATE "user_settings" SET "midThighDistanceCm" = 4 WHERE "userId" = ${USER}`);
          await refused(() => tx.$executeRaw`UPDATE "user_settings" SET "midThighDistanceCm" = 31 WHERE "userId" = ${USER}`);

          const forced = await tx.$queryRaw<{ f: boolean }[]>`
            SELECT relforcerowsecurity AS f FROM pg_class
            WHERE relnamespace = current_schema()::regnamespace AND relname = 'body_measurement'`;
          expect(forced[0]?.f).toBe(true);

          // down.sql refuses while the skinfold exists, then runs once it is gone.
          await refused(() => run('down.sql'));
          await tx.$executeRaw`DELETE FROM "body_measurement" WHERE "id" = 'pk-skinfold'`;
          await run('down.sql');
          const columns = await tx.$queryRaw<{ column_name: string }[]>`
            SELECT column_name FROM information_schema.columns
            WHERE table_schema = current_schema() AND table_name = 'user_settings' AND column_name = 'midThighDistanceCm'`;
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
