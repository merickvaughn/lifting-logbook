// Real-Postgres check of the migration that blanks a custom program's activation non-names (#973).
// Postgres is provisioned by jest.global-setup.js. `owner` is the owner connection, a superuser,
// which row-level security never filters; the migration runs as a role like the migrate job's
// instead: no superuser, no BYPASSRLS, a member of the tables' owner, which FORCE ROW LEVEL
// SECURITY binds (#1236). Everything, the role included, is created in one transaction that always
// rolls back.
import 'reflect-metadata';
import { PrismaClient } from '@prisma/client';
import { migrationStatements } from '../testing/migration-statements';

// See programs.db.e2e.spec.ts (#567): headroom for a contended full-suite Windows run.
const DB_E2E_HOOK_TIMEOUT_MS = 30_000;

const USER = 'db-e2e-activation-migration';
const MIGRATION = '20261220180000_blank_spec_activation_classifications';
const PROBE = 'activation_migrator_probe';

const OWNER_DATABASE_URL = process.env.LIFTING_TC_OWNER_DATABASE_URL;
const describeOrSkip = OWNER_DATABASE_URL ? describe : describe.skip;

const SPEC_ROW = {
  week: 1,
  offset: 0,
  increment: 5,
  sets: 3,
  reps: 5,
  amrap: false,
  warmUpPct: '0.4,0.5,0.6',
  wtDecrementPct: 0,
};

class Rollback extends Error {}

describeOrSkip('the activation migration (#973)', () => {
  let owner: PrismaClient;

  beforeAll(() => {
    owner = new PrismaClient({ datasources: { db: { url: OWNER_DATABASE_URL ?? '' } } });
  });

  afterAll(async () => {
    await owner?.$disconnect();
  }, DB_E2E_HOOK_TIMEOUT_MS);

  it('blanks the classifications and placeholders, keeps movement names, and leaves FORCE on', async () => {
    const statements = migrationStatements(MIGRATION);
    expect(statements.filter((s) => /NO FORCE ROW LEVEL SECURITY/.test(s))).toHaveLength(2);
    expect(statements.some((s) => s.startsWith('UPDATE'))).toBe(true);

    // '\u00a0compound' is a spreadsheet cell with a no-break space: JavaScript's trim() strips it, so
    // storedActivation clears it, and the migration must too.
    const stored = ['compound', ' Isolation ', 'none', 'N/A', '\t', '', '\u00a0compound\u3000', 'Band Pull-Apart', 'Compound Row'];
    try {
      await owner.$transaction(
        async (tx) => {
          const [{ tableowner }] = await tx.$queryRaw<{ tableowner: string }[]>`
            SELECT tableowner FROM pg_tables WHERE schemaname = current_schema() AND tablename = 'custom_program_spec'`;
          const program = await tx.customProgram.create({
            data: {
              userId: USER,
              name: 'Saved before #973',
              specs: { create: stored.map((activation, i) => ({ ...SPEC_ROW, lift: `Lift ${i + 1}`, order: i + 1, activation })) },
            },
          });

          await tx.$executeRawUnsafe(`CREATE ROLE "${PROBE}" NOSUPERUSER NOBYPASSRLS NOLOGIN`);
          await tx.$executeRawUnsafe(`GRANT "${tableowner}" TO "${PROBE}"`);
          await tx.$executeRawUnsafe(`SET LOCAL ROLE "${PROBE}"`);
          for (const statement of statements) await tx.$executeRawUnsafe(statement);
          await tx.$executeRawUnsafe('RESET ROLE');

          const rows = await tx.customProgramSpec.findMany({ where: { programId: program.id }, orderBy: { order: 'asc' } });
          expect(rows.map((r) => r.activation)).toEqual(['', '', '', '', '', '', '', 'Band Pull-Apart', 'Compound Row']);

          const forced = await tx.$queryRaw<{ relname: string; relforcerowsecurity: boolean }[]>`
            SELECT relname, relforcerowsecurity FROM pg_class
            WHERE relnamespace = current_schema()::regnamespace AND relname IN ('custom_program', 'custom_program_spec')
            ORDER BY relname`;
          expect(forced).toEqual([
            { relname: 'custom_program', relforcerowsecurity: true },
            { relname: 'custom_program_spec', relforcerowsecurity: true },
          ]);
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
