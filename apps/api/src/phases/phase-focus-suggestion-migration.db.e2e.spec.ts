// Real-Postgres test of 20261216070000_phase_focus_suggestion_dismissed (#2478) and its down.sql. As
// in focus-qualities-migration.db.e2e.spec.ts: the migration already ran on the test database, so the
// test runs down.sql and the migration again as a role like the migrate job's (the table's owner,
// neither superuser nor BYPASSRLS), in one transaction that always rolls back.
import 'reflect-metadata';
import { PrismaClient } from '@prisma/client';
import { migrationStatements } from '../testing/migration-statements';

// See programs.db.e2e.spec.ts (#567): headroom for a contended full-suite Windows run.
const DB_E2E_HOOK_TIMEOUT_MS = 30_000;

const OWNER_DATABASE_URL = process.env.LIFTING_TC_OWNER_DATABASE_URL;
const describeOrSkip = OWNER_DATABASE_URL ? describe : describe.skip;

const PROBE = 'phase_focus_migrator_probe';
const MIGRATION = '20261216070000_phase_focus_suggestion_dismissed';

class Rollback extends Error {}

describeOrSkip('20261216070000_phase_focus_suggestion_dismissed (#2478)', () => {
  let owner: PrismaClient;

  beforeAll(() => {
    owner = new PrismaClient({ datasources: { db: { url: OWNER_DATABASE_URL ?? '' } } });
  });
  afterAll(async () => {
    await owner.$disconnect();
  });

  it('gives every stored phase a suggestion not turned down, adds the look-ahead, and down.sql undoes both', async () => {
    const attempt = owner.$transaction(
      async (tx) => {
        const run = async (file: 'migration.sql' | 'down.sql') => {
          await tx.$executeRawUnsafe(`SET LOCAL ROLE "${PROBE}"`);
          for (const statement of migrationStatements(MIGRATION, file)) await tx.$executeRawUnsafe(statement);
          await tx.$executeRawUnsafe('RESET ROLE');
        };
        const columns = async (table = 'phase_stretch') =>
          (
            await tx.$queryRaw<{ name: string }[]>`
              SELECT column_name AS name FROM information_schema.columns
              WHERE table_schema = current_schema() AND table_name = ${table}`
          ).map((c) => c.name);
        // Each refusal runs in a savepoint, since a failed statement aborts the transaction.
        const refused = async (attempt: () => Promise<unknown>) => {
          await tx.$executeRawUnsafe('SAVEPOINT attempt');
          await expect(attempt()).rejects.toThrow();
          await tx.$executeRawUnsafe('ROLLBACK TO SAVEPOINT attempt');
        };
        const owners = await tx.$queryRaw<{ tableowner: string }[]>`
          SELECT DISTINCT tableowner FROM pg_tables
          WHERE schemaname = current_schema() AND tablename IN ('phase_stretch', 'user_settings')`;
        await tx.$executeRawUnsafe(`CREATE ROLE "${PROBE}" NOSUPERUSER NOBYPASSRLS NOLOGIN`);
        for (const { tableowner } of owners) await tx.$executeRawUnsafe(`GRANT "${tableowner}" TO "${PROBE}"`);

        await run('down.sql');
        expect(await columns()).not.toContain('focusSuggestionDismissed');
        expect(await columns('user_settings')).not.toContain('phaseSuggestionDays');
        await tx.$executeRaw`INSERT INTO "user_settings" ("userId") VALUES ('db-e2e-phase-focus')`;
        // A row from the old schema, written as the old API revision writes it.
        await tx.$executeRaw`
          INSERT INTO "phase_stretch" ("id", "userId", "setting", "phase", "startDate")
          VALUES ('pf-1', 'db-e2e-phase-focus', 'training', 'power', '2026-12-16'::date)`;

        await run('migration.sql');
        const rows = await tx.$queryRaw<{ dismissed: boolean }[]>`
          SELECT "focusSuggestionDismissed" AS dismissed FROM "phase_stretch" WHERE "id" = 'pf-1'`;
        expect(rows).toEqual([{ dismissed: false }]);
        const forced = await tx.$queryRaw<{ f: boolean }[]>`
          SELECT relforcerowsecurity AS f FROM pg_class
          WHERE relnamespace = current_schema()::regnamespace AND relname = 'phase_stretch'`;
        expect(forced[0]?.f).toBe(true);

        // The look-ahead (#2478): an existing row reads null, 0 and 60 are kept, and 61 and -1 are refused.
        expect(await columns('user_settings')).toContain('phaseSuggestionDays');
        const days = async () =>
          (
            await tx.$queryRaw<{ days: number | null }[]>`
              SELECT "phaseSuggestionDays" AS days FROM "user_settings" WHERE "userId" = 'db-e2e-phase-focus'`
          )[0]?.days;
        expect(await days()).toBeNull();
        for (const ok of [0, 60]) {
          await tx.$executeRaw`UPDATE "user_settings" SET "phaseSuggestionDays" = ${ok} WHERE "userId" = 'db-e2e-phase-focus'`;
          expect(await days()).toBe(ok);
        }
        for (const bad of [61, -1]) {
          await refused(
            () => tx.$executeRaw`UPDATE "user_settings" SET "phaseSuggestionDays" = ${bad} WHERE "userId" = 'db-e2e-phase-focus'`,
          );
        }
        throw new Rollback();
      },
      { timeout: DB_E2E_HOOK_TIMEOUT_MS },
    );
    // A failed assertion surfaces as itself, with its diff.
    await attempt.catch((err: unknown) => {
      if (!(err instanceof Rollback)) throw err;
    });
    // Room for the transaction's full timeout, so Jest doesn't abandon it with its locks held.
  }, DB_E2E_HOOK_TIMEOUT_MS * 2);
});
