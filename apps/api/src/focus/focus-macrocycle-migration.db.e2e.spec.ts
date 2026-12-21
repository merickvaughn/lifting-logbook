// Real-Postgres test of 20261221120000_focus_block_macrocycle_length (#2672) and its down.sql. As in
// focus-qualities-migration.db.e2e.spec.ts: the migration already ran on the test database, so the
// test runs down.sql and the migration again as a role like the migrate job's (the table's owner,
// neither superuser nor BYPASSRLS), in one transaction that always rolls back.
import 'reflect-metadata';
import { PrismaClient } from '@prisma/client';
import { FOCUS_PERIODS } from '@lifting-logbook/types/values';
import { migrationStatements } from '../testing/migration-statements';

// See programs.db.e2e.spec.ts (#567): headroom for a contended full-suite Windows run.
const DB_E2E_HOOK_TIMEOUT_MS = 30_000;

const USER = 'db-e2e-focus-macrocycle';
const OWNER_DATABASE_URL = process.env.LIFTING_TC_OWNER_DATABASE_URL;
const describeOrSkip = OWNER_DATABASE_URL ? describe : describe.skip;

const PROBE = 'focus_macrocycle_migrator_probe';
const MIGRATION = '20261221120000_focus_block_macrocycle_length';

class Rollback extends Error {}

describeOrSkip('20261221120000_focus_block_macrocycle_length (#2672)', () => {
  let owner: PrismaClient;

  beforeAll(() => {
    owner = new PrismaClient({ datasources: { db: { url: OWNER_DATABASE_URL ?? '' } } });
  });
  afterAll(async () => {
    await owner.$disconnect();
  });

  it('allows a macrocycle block with both dates only, and down.sql refuses while one exists', async () => {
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
          const insertOld = (id: string, period: string) =>
            tx.$executeRaw`INSERT INTO "focus_block" ("id", "userId", "series", "area", "period", "align", "start", "selection", "overlap", "progression", "priority", "timer", "onEnd", "nextArea", "pool")
              VALUES (${id}, ${USER}, ${id}, 'Core', ${period}, 'custom', '2026-12-21'::date, 'rules', 'reduce', 'double', 1,
                '{"prep":10,"set":45,"rest":60}'::jsonb, 'prompt', NULL, '[]'::jsonb)`;
          const insert = (id: string, period: string, macrocycleStart: string | null, end: string | null) =>
            tx.$executeRaw`INSERT INTO "focus_block" ("id", "userId", "series", "area", "period", "align", "start", "macrocycleStart", "end", "selection", "overlap", "progression", "priority", "timer", "onEnd", "nextArea", "pool")
              VALUES (${id}, ${USER}, ${id}, 'Core', ${period}, 'custom', '2026-12-21'::date, ${macrocycleStart}::date, ${end}::date, 'rules', 'reduce', 'double', 1,
                '{"prep":10,"set":45,"rest":60}'::jsonb, 'prompt', NULL, '[]'::jsonb)`;
          const periods = async () => {
            const check = await tx.$queryRaw<{ def: string }[]>`
              SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conname = 'focus_block_period_check'`;
            return [...(check[0]?.def ?? '').matchAll(/'([^']+)'/g)].map((m) => m[1]).sort();
          };
          const owners = await tx.$queryRaw<{ tableowner: string }[]>`
            SELECT DISTINCT tableowner FROM pg_tables
            WHERE schemaname = current_schema() AND tablename = 'focus_block'`;
          await tx.$executeRawUnsafe(`CREATE ROLE "${PROBE}" NOSUPERUSER NOBYPASSRLS NOLOGIN`);
          for (const { tableowner } of owners) await tx.$executeRawUnsafe(`GRANT "${tableowner}" TO "${PROBE}"`);

          // Before: no macrocycle period; a block from then keeps its period through the migration.
          await run('down.sql');
          await refused(() => insertOld('fm-before', 'macrocycle'));
          await insertOld('fm-old', 'quarterly');

          await run('migration.sql');

          expect(await periods()).toEqual([...FOCUS_PERIODS].sort());
          const old = await tx.$queryRaw<{ period: string; macrocycleStart: Date | null; end: Date | null }[]>`
            SELECT "period", "macrocycleStart", "end" FROM "focus_block" WHERE "id" = 'fm-old'`;
          expect(old).toEqual([{ period: 'quarterly', macrocycleStart: null, end: null }]);

          // Both dates with 'macrocycle', neither with another period.
          await insert('fm-macro', 'macrocycle', '2026-12-21', '2027-03-12');
          await refused(() => insert('fm-no-end', 'macrocycle', '2026-12-21', null));
          await refused(() => insert('fm-no-start', 'macrocycle', null, '2027-03-12'));
          await refused(() => insert('fm-monthly-end', 'monthly', null, '2027-03-12'));
          await refused(() => insert('fm-monthly-start', 'monthly', '2026-12-21', null));

          const forced = await tx.$queryRaw<{ f: boolean }[]>`
            SELECT relforcerowsecurity AS f FROM pg_class
            WHERE relnamespace = current_schema()::regnamespace AND relname = 'focus_block'`;
          expect(forced[0]?.f).toBe(true);

          // down.sql refuses while a macrocycle block exists, and runs once none does.
          await refused(() => run('down.sql'));
          await tx.$executeRaw`DELETE FROM "focus_block" WHERE "id" = 'fm-macro'`;
          await run('down.sql');
          expect(await periods()).toEqual(['monthly', 'quarterly']);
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
