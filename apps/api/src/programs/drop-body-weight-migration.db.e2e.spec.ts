// Real-Postgres test of 20261209190000_drop_body_weight (#1867) and its down.sql. Postgres is
// provisioned by jest.global-setup.js. The migration already ran on the test database, so the test
// recreates body_weight with down.sql, seeds it, and runs the migration again as a role like the
// migrate job's: the tables' owner, neither superuser nor BYPASSRLS, which FORCE ROW LEVEL SECURITY
// binds (#1236). Everything runs in one transaction that always rolls back.
import 'reflect-metadata';
import { PrismaClient } from '@prisma/client';
import { migrationStatements, restoreBodyWeightTable } from '../testing/migration-statements';

// See programs.db.e2e.spec.ts (#567): headroom for a contended full-suite Windows run.
const DB_E2E_HOOK_TIMEOUT_MS = 30_000;

const USER = 'db-e2e-drop-body-weight';
const OWNER_DATABASE_URL = process.env.LIFTING_TC_OWNER_DATABASE_URL;
const describeOrSkip = OWNER_DATABASE_URL ? describe : describe.skip;

const PROBE = 'drop_body_weight_migrator_probe';
const MIGRATION = '20261209190000_drop_body_weight';

class Rollback extends Error {}

describeOrSkip('20261209190000_drop_body_weight (#1867)', () => {
  let owner: PrismaClient;

  beforeAll(() => {
    owner = new PrismaClient({ datasources: { db: { url: OWNER_DATABASE_URL ?? '' } } });
  });
  afterAll(async () => {
    await owner.$disconnect();
  });

  it('copies only the weigh-ins added after #1864 finished, keeps newer values, drops the table, and down.sql restores it', async () => {
    try {
      await owner.$transaction(
        async (tx) => {
          await restoreBodyWeightTable(tx);
          const [finished] = await tx.$queryRaw<{ at: Date }[]>`
            SELECT max("finished_at") AS at FROM "_prisma_migrations"
            WHERE "migration_name" = '20261208213000_body_measurement' AND "rolled_back_at" IS NULL`;
          if (!finished?.at) throw new Error('20261208213000_body_measurement has not finished on the test database');
          const hoursAfter = (h: number) => new Date(finished.at.getTime() + h * 3_600_000).toISOString();
          const weighIn = (id: string, date: string, createdAt: string, weight: number) =>
            tx.$executeRaw`INSERT INTO "body_weight" ("id", "userId", "date", "weight", "unit", "createdAt")
              VALUES (${id}, ${USER}, ${date}::date, ${weight}, 'lbs', ${createdAt}::timestamptz AT TIME ZONE 'UTC')`;

          // Added by the old revision after the switch: copied.
          await weighIn('dbw-late', '2026-05-01', hoursAfter(1), 181);
          // Added after the switch, but the new revision recorded that date too: the newer value wins.
          await weighIn('dbw-late-conflict', '2026-05-02', hoursAfter(1), 190);
          await tx.bodyMeasurement.create({
            data: { id: 'dbw-new', userId: USER, date: new Date('2026-05-02T00:00:00.000Z'), kind: 'weight', side: 'none', value: 195, unit: 'lbs' },
          });
          // Copied by #1864, then deleted by the lifter from body_measurement: stays deleted.
          await weighIn('dbw-deleted', '2026-04-01', hoursAfter(-24), 179);

          const owners = await tx.$queryRaw<{ tableowner: string }[]>`
            SELECT DISTINCT tableowner FROM pg_tables
            WHERE schemaname = current_schema() AND tablename IN ('body_weight', 'body_measurement', '_prisma_migrations')`;
          await tx.$executeRawUnsafe(`CREATE ROLE "${PROBE}" NOSUPERUSER NOBYPASSRLS NOLOGIN`);
          for (const { tableowner } of owners) await tx.$executeRawUnsafe(`GRANT "${tableowner}" TO "${PROBE}"`);
          await tx.$executeRawUnsafe(`SET LOCAL ROLE "${PROBE}"`);
          for (const statement of migrationStatements(MIGRATION)) await tx.$executeRawUnsafe(statement);
          await tx.$executeRawUnsafe('RESET ROLE');

          const weights = async () =>
            (
              await tx.bodyMeasurement.findMany({ where: { userId: USER, kind: 'weight' }, orderBy: { date: 'asc' } })
            ).map(({ id, date, side, value }) => ({ id, date: date.toISOString().slice(0, 10), side, value }));
          expect(await weights()).toEqual([
            { id: 'dbw-late', date: '2026-05-01', side: 'none', value: 181 },
            { id: 'dbw-new', date: '2026-05-02', side: 'none', value: 195 },
          ]);
          const [gone] = await tx.$queryRaw<{ t: string | null }[]>`SELECT to_regclass('body_weight')::text AS t`;
          expect(gone?.t).toBeNull();
          const [measurementForced] = await tx.$queryRaw<{ f: boolean }[]>`
            SELECT relforcerowsecurity AS f FROM pg_class
            WHERE relnamespace = current_schema()::regnamespace AND relname = 'body_measurement'`;
          expect(measurementForced?.f).toBe(true);

          // down.sql puts the table back, filled from body_measurement, with FORCE on both tables.
          await restoreBodyWeightTable(tx);
          const restored = await tx.$queryRaw<{ id: string; date: string; weight: number; unit: string }[]>`
            SELECT "id", "date"::text AS date, "weight", "unit" FROM "body_weight" WHERE "userId" = ${USER} ORDER BY "date"`;
          expect(restored).toEqual([
            { id: 'dbw-late', date: '2026-05-01', weight: 181, unit: 'lbs' },
            { id: 'dbw-new', date: '2026-05-02', weight: 195, unit: 'lbs' },
          ]);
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
    throw new Error('the migration transaction committed');
    // Room for the transaction's full timeout, so Jest doesn't abandon it with its locks held.
  }, DB_E2E_HOOK_TIMEOUT_MS * 2);
});
