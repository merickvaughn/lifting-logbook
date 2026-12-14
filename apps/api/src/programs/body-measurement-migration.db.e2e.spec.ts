// Real-Postgres test of 20261208213000_body_measurement's copy (#1864). Postgres is provisioned by
// jest.global-setup.js. The migration already ran on the test database, so its copy statements run
// again here on seeded rows, as a role like the migrate job's: the tables' owner, neither superuser
// nor BYPASSRLS, which FORCE ROW LEVEL SECURITY binds (#1236, as logged-body-weight-migration.db.e2e.spec.ts
// does). Everything runs in one transaction that always rolls back.
import 'reflect-metadata';
import { existsSync, readdirSync, readFileSync } from 'fs';
import path from 'path';
import { PrismaClient } from '@prisma/client';
import { MEASUREMENT_SIDES, UNITS_BY_VALUE_TYPE } from '@lifting-logbook/core';
import { migrationStatements, restoreBodyWeightTable } from '../testing/migration-statements';

// See programs.db.e2e.spec.ts (#567): headroom for a contended full-suite Windows run.
const DB_E2E_HOOK_TIMEOUT_MS = 30_000;

const USER = 'db-e2e-body-measurement';
const OTHER_USER = 'db-e2e-body-measurement-other';

const OWNER_DATABASE_URL = process.env.LIFTING_TC_OWNER_DATABASE_URL;
const describeOrSkip = OWNER_DATABASE_URL ? describe : describe.skip;

const PROBE = 'body_measurement_migrator_probe';
const MIGRATION = '20261208213000_body_measurement';

/** The copy: from the statement that lifts FORCE on body_weight to the end of the file. */
const copyStatements = (): string[] => {
  const all = migrationStatements(MIGRATION);
  const start = all.findIndex((s) => /^ALTER TABLE "body_weight" NO FORCE ROW LEVEL SECURITY/.test(s));
  return start === -1 ? [] : all.slice(start);
};

class Rollback extends Error {}

// Needs no database: the API validates against the catalog, so a side or unit the catalog allows
// and the CHECK refuses would be a 500 on write.
describe('20261208213000_body_measurement CHECK constraints (#1864)', () => {
  const dir = path.join(__dirname, '../../prisma/migrations');
  // Every migration in order, so a later one that replaces a CHECK (#2272 added mm) wins.
  const migrations = readdirSync(dir)
    .filter((name) => existsSync(path.join(dir, name, 'migration.sql')))
    .sort()
    .map((name) => readFileSync(path.join(dir, name, 'migration.sql'), 'utf8'));
  const listed = (constraint: string): string[] => {
    const pattern = new RegExp(`"${constraint}" CHECK \\("\\w+" IN \\(([^)]*)\\)\\)`, 'g');
    const last = migrations.flatMap((sql) => [...sql.matchAll(pattern)]).at(-1);
    return last?.[1]?.split(',').map((v) => v.trim().replace(/^'|'$/g, '')) ?? [];
  };

  it('allows exactly the catalog sides', () => {
    expect(listed('body_measurement_side_check').sort()).toEqual([...MEASUREMENT_SIDES].sort());
  });

  it('allows exactly the catalog units', () => {
    expect(listed('body_measurement_unit_check').sort()).toEqual(Object.values(UNITS_BY_VALUE_TYPE).flat().sort());
  });
});

describeOrSkip('20261208213000_body_measurement copy (#1864)', () => {
  let owner: PrismaClient;

  beforeAll(() => {
    owner = new PrismaClient({ datasources: { db: { url: OWNER_DATABASE_URL ?? '' } } });
  });
  afterAll(async () => {
    await owner.$disconnect();
  });

  it('copies each body_weight row as kind weight, side none, in its own unit, and leaves body_weight', async () => {
    const statements = copyStatements();
    expect(statements.filter((s) => /^INSERT INTO "body_measurement"/.test(s))).toHaveLength(1);

    try {
      await owner.$transaction(
        async (tx) => {
          // 20261209190000_drop_body_weight (#1867) dropped the table; put it back for this test.
          await restoreBodyWeightTable(tx);
          const weighIn = (id: string, userId: string, date: string, weight: number, unit: string) =>
            tx.$executeRaw`INSERT INTO "body_weight" ("id", "userId", "date", "weight", "unit")
              VALUES (${id}, ${userId}, ${date}::date, ${weight}, ${unit})`;
          await weighIn('bm-mig-lb', USER, '2026-04-20', 180.5, 'lbs');
          await weighIn('bm-mig-kg', USER, '2026-04-23', 81.6, 'kg');
          await weighIn('bm-mig-other', OTHER_USER, '2026-04-20', 150, 'lbs');

          const [table] = await tx.$queryRaw<{ tableowner: string }[]>`
            SELECT tableowner FROM pg_tables WHERE schemaname = current_schema() AND tablename = 'body_measurement'`;
          if (!table) throw new Error('body_measurement has no owner in pg_tables');
          // Put body_measurement back in the state the copy ran against: empty (other suites on this
          // worker leave rows, which the copy would collide with), and not yet FORCEd.
          // NO FORCE first, so the DELETE reaches every row whether or not the owner bypasses RLS.
          await tx.$executeRawUnsafe('ALTER TABLE "body_measurement" NO FORCE ROW LEVEL SECURITY');
          await tx.$executeRawUnsafe('DELETE FROM "body_measurement"');
          await tx.$executeRawUnsafe(`CREATE ROLE "${PROBE}" NOSUPERUSER NOBYPASSRLS NOLOGIN`);
          await tx.$executeRawUnsafe(`GRANT "${table.tableowner}" TO "${PROBE}"`);
          await tx.$executeRawUnsafe(`SET LOCAL ROLE "${PROBE}"`);
          for (const statement of statements) await tx.$executeRawUnsafe(statement);
          await tx.$executeRawUnsafe('RESET ROLE');

          const copied = await tx.bodyMeasurement.findMany({
            where: { userId: { in: [USER, OTHER_USER] } },
            orderBy: [{ userId: 'asc' }, { date: 'asc' }],
          });
          expect(
            copied.map(({ id, userId, date, kind, side, value, unit }) => ({
              id,
              userId,
              date: date.toISOString().slice(0, 10),
              kind,
              side,
              value,
              unit,
            })),
          ).toEqual([
            { id: 'bm-mig-lb', userId: USER, date: '2026-04-20', kind: 'weight', side: 'none', value: 180.5, unit: 'lbs' },
            { id: 'bm-mig-kg', userId: USER, date: '2026-04-23', kind: 'weight', side: 'none', value: 81.6, unit: 'kg' },
            { id: 'bm-mig-other', userId: OTHER_USER, date: '2026-04-20', kind: 'weight', side: 'none', value: 150, unit: 'lbs' },
          ]);

          // body_weight is still there, with its rows.
          const [left] = await tx.$queryRaw<{ n: number }[]>`
            SELECT count(*)::int AS n FROM "body_weight" WHERE "userId" IN (${USER}, ${OTHER_USER})`;
          expect(left?.n).toBe(3);

          // Both tables are FORCEd again once the copy is done.
          const forced = await tx.$queryRaw<{ relname: string; relforcerowsecurity: boolean }[]>`
            SELECT relname, relforcerowsecurity FROM pg_class
            WHERE relnamespace = current_schema()::regnamespace AND relname IN ('body_weight', 'body_measurement')
            ORDER BY relname`;
          expect(forced).toEqual([
            { relname: 'body_measurement', relforcerowsecurity: true },
            { relname: 'body_weight', relforcerowsecurity: true },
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
    throw new Error('the copy transaction committed');
    // Room for the transaction's full timeout, so Jest doesn't abandon it with its locks held.
  }, DB_E2E_HOOK_TIMEOUT_MS * 2);
});
