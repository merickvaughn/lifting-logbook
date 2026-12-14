// Real-Postgres test of 20261213210000_focus_areas_thigh_forearm (#2273) and its down.sql. As in
// physique-kinds-migration.db.e2e.spec.ts: the migration already ran on the test database, so the
// test runs down.sql and the migration again as a role like the migrate job's (the table's owner,
// neither superuser nor BYPASSRLS), in one transaction that always rolls back.
import 'reflect-metadata';
import { PrismaClient } from '@prisma/client';
import { FOCUS_AREAS } from '@lifting-logbook/types/values';
import { migrationStatements } from '../testing/migration-statements';

// See programs.db.e2e.spec.ts (#567): headroom for a contended full-suite Windows run.
const DB_E2E_HOOK_TIMEOUT_MS = 30_000;

const USER = 'db-e2e-focus-areas';
const OWNER_DATABASE_URL = process.env.LIFTING_TC_OWNER_DATABASE_URL;
const describeOrSkip = OWNER_DATABASE_URL ? describe : describe.skip;

const PROBE = 'focus_areas_migrator_probe';
const MIGRATION = '20261213210000_focus_areas_thigh_forearm';
const NEW_AREAS = ['Quads', 'Hamstrings', 'Forearms'];

class Rollback extends Error {}

describeOrSkip('20261213210000_focus_areas_thigh_forearm (#2273)', () => {
  let owner: PrismaClient;

  beforeAll(() => {
    owner = new PrismaClient({ datasources: { db: { url: OWNER_DATABASE_URL ?? '' } } });
  });
  afterAll(async () => {
    await owner.$disconnect();
  });

  it('allows the thigh and forearm areas, and down.sql refuses while a block uses one', async () => {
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
          const insertBlock = (id: string, area: string, nextArea: string | null) =>
            tx.$executeRaw`INSERT INTO "focus_block" ("id", "userId", "series", "area", "period", "align", "start", "selection", "overlap", "progression", "priority", "timer", "onEnd", "nextArea", "pool")
              VALUES (${id}, ${USER}, ${id}, ${area}, 'monthly', 'calendar', '2026-12-01'::date, 'rules', 'reduce', 'double', 1,
                '{"prep":10,"set":45,"rest":60}'::jsonb, 'prompt', ${nextArea}, '[]'::jsonb)`;
          const listed = async (conname: string) => {
            const check = await tx.$queryRaw<{ def: string }[]>`
              SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conname = ${conname}`;
            return [...(check[0]?.def ?? '').matchAll(/'([^']+)'/g)].map((m) => m[1]).sort();
          };
          const owners = await tx.$queryRaw<{ tableowner: string }[]>`
            SELECT DISTINCT tableowner FROM pg_tables
            WHERE schemaname = current_schema() AND tablename = 'focus_block'`;
          await tx.$executeRawUnsafe(`CREATE ROLE "${PROBE}" NOSUPERUSER NOBYPASSRLS NOLOGIN`);
          for (const { tableowner } of owners) await tx.$executeRawUnsafe(`GRANT "${tableowner}" TO "${PROBE}"`);

          // Before: each new area is refused as an area and as a next area.
          await run('down.sql');
          for (const area of NEW_AREAS) {
            await refused(() => insertBlock(`fa-before-${area}`, area, null));
            await refused(() => insertBlock(`fa-before-next-${area}`, 'Core', area));
          }

          await run('migration.sql');

          // Both CHECKs list exactly FOCUS_AREAS.
          expect(await listed('focus_block_area_check')).toEqual([...FOCUS_AREAS].sort());
          expect(await listed('focus_block_next_area_check')).toEqual([...FOCUS_AREAS].sort());
          await refused(() => insertBlock('fa-unknown', 'Thighs', null));

          for (const area of NEW_AREAS) await insertBlock(`fa-${area}`, area, 'Core');
          await insertBlock('fa-next', 'Core', 'Forearms');

          const forced = await tx.$queryRaw<{ f: boolean }[]>`
            SELECT relforcerowsecurity AS f FROM pg_class
            WHERE relnamespace = current_schema()::regnamespace AND relname = 'focus_block'`;
          expect(forced[0]?.f).toBe(true);

          // down.sql refuses while a block uses a new area, as its area or its next area, and runs
          // once none does.
          await refused(() => run('down.sql'));
          for (const area of NEW_AREAS) await tx.$executeRaw`DELETE FROM "focus_block" WHERE "id" = ${`fa-${area}`}`;
          await refused(() => run('down.sql'));
          await tx.$executeRaw`DELETE FROM "focus_block" WHERE "id" = 'fa-next'`;
          await run('down.sql');
          expect(await listed('focus_block_area_check')).toEqual(
            FOCUS_AREAS.filter((area) => !NEW_AREAS.includes(area)).sort(),
          );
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
