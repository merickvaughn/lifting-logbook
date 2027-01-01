// Real-Postgres test of 20261231120000_compliance_skip_reason_and_goal (#3436) and its down.sql. As
// in phase-focus-suggestion-migration.db.e2e.spec.ts: the migration already ran on the test database,
// so the test runs down.sql and the migration again as a role like the migrate job's (the table's
// owner, neither superuser nor BYPASSRLS), in one transaction that always rolls back.
import 'reflect-metadata';
import { PrismaClient } from '@prisma/client';
import { SKIP_REASONS } from '@lifting-logbook/types/values';
import { migrationStatements } from '../testing/migration-statements';

// See programs.db.e2e.spec.ts (#567): headroom for a contended full-suite Windows run.
const DB_E2E_HOOK_TIMEOUT_MS = 30_000;

const OWNER_DATABASE_URL = process.env.LIFTING_TC_OWNER_DATABASE_URL;
const describeOrSkip = OWNER_DATABASE_URL ? describe : describe.skip;

const PROBE = 'compliance_migrator_probe';
const MIGRATION = '20261231120000_compliance_skip_reason_and_goal';
const USER = 'db-e2e-compliance';

class Rollback extends Error {}

describeOrSkip('20261231120000_compliance_skip_reason_and_goal (#3436)', () => {
  let owner: PrismaClient;

  beforeAll(() => {
    owner = new PrismaClient({ datasources: { db: { url: OWNER_DATABASE_URL ?? '' } } });
  });
  afterAll(async () => {
    await owner.$disconnect();
  });

  // spec: requirement-320, requirement-321
  it('keeps every stored skip with no reason code, holds codes and goals to their lists, and down.sql undoes both', async () => {
    const attempt = owner.$transaction(
      async (tx) => {
        const run = async (file: 'migration.sql' | 'down.sql') => {
          await tx.$executeRawUnsafe(`SET LOCAL ROLE "${PROBE}"`);
          for (const statement of migrationStatements(MIGRATION, file)) await tx.$executeRawUnsafe(statement);
          await tx.$executeRawUnsafe('RESET ROLE');
        };
        const columns = async (table: string) =>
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
          WHERE schemaname = current_schema() AND tablename IN ('workout_skip_override', 'user_settings')`;
        await tx.$executeRawUnsafe(`CREATE ROLE "${PROBE}" NOSUPERUSER NOBYPASSRLS NOLOGIN`);
        for (const { tableowner } of owners) await tx.$executeRawUnsafe(`GRANT "${tableowner}" TO "${PROBE}"`);

        await run('down.sql');
        expect(await columns('workout_skip_override')).not.toContain('reasonCode');
        expect(await columns('user_settings')).not.toContain('complianceGoal');
        // Rows from the old schema, written as the old API revision writes them.
        await tx.$executeRaw`INSERT INTO "user_settings" ("userId") VALUES (${USER})`;
        await tx.$executeRaw`
          INSERT INTO "workout_skip_override" ("id", "userId", "program", "macrocycleNum", "workoutNum", "reason")
          VALUES ('cs-1', ${USER}, '5-3-1', 1, 1, 'Travel')`;

        await run('migration.sql');

        // A skip saved before the list keeps its note and has no code; each listed code is kept
        // and any other is refused.
        const skip = async () =>
          (
            await tx.$queryRaw<{ reason: string | null; code: string | null }[]>`
              SELECT "reason", "reasonCode" AS code FROM "workout_skip_override" WHERE "id" = 'cs-1'`
          )[0];
        expect(await skip()).toEqual({ reason: 'Travel', code: null });
        for (const ok of SKIP_REASONS) {
          await tx.$executeRaw`UPDATE "workout_skip_override" SET "reasonCode" = ${ok} WHERE "id" = 'cs-1'`;
          expect((await skip())?.code).toBe(ok);
        }
        for (const bad of ['hangover', 'Injury', '']) {
          await refused(() => tx.$executeRaw`UPDATE "workout_skip_override" SET "reasonCode" = ${bad} WHERE "id" = 'cs-1'`);
        }

        // The goal: an existing row reads null, 1 and 100 are kept, and 0 and 101 are refused.
        const goal = async () =>
          (
            await tx.$queryRaw<{ goal: number | null }[]>`
              SELECT "complianceGoal" AS goal FROM "user_settings" WHERE "userId" = ${USER}`
          )[0]?.goal;
        expect(await goal()).toBeNull();
        for (const ok of [1, 100]) {
          await tx.$executeRaw`UPDATE "user_settings" SET "complianceGoal" = ${ok} WHERE "userId" = ${USER}`;
          expect(await goal()).toBe(ok);
        }
        for (const bad of [0, 101]) {
          await refused(() => tx.$executeRaw`UPDATE "user_settings" SET "complianceGoal" = ${bad} WHERE "userId" = ${USER}`);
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
