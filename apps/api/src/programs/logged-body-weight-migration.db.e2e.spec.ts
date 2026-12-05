// Real-Postgres test of 20261205120000_lift_record_logged_body_weight's backfill (#1613). Postgres
// is provisioned by jest.global-setup.js. The migration already ran on the test database, so its
// statements are run again here on seeded rows, as a role like the migrate job's: the tables'
// owner, neither superuser nor BYPASSRLS, which FORCE ROW LEVEL SECURITY binds (#1236, as
// progression.db.e2e.spec.ts does). Everything runs in one transaction that always rolls back.
import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import { PrismaClient } from '@prisma/client';
import { liftRecordNaturalKey } from '@lifting-logbook/core';

// See programs.db.e2e.spec.ts (#567): headroom for a contended full-suite Windows run.
const DB_E2E_HOOK_TIMEOUT_MS = 30_000;

const USER = 'db-e2e-logged-bw';
const OTHER_USER = 'db-e2e-logged-bw-other';
const FOCUS_USER = 'db-e2e-logged-bw-focus';
const OTHER_POOL_USER = 'db-e2e-logged-bw-other-pool';
const SHADOW_USER = 'db-e2e-logged-bw-shadow';

const OWNER_DATABASE_URL = process.env.LIFTING_TC_OWNER_DATABASE_URL;
const describeOrSkip = OWNER_DATABASE_URL ? describe : describe.skip;

const MIGRATION_SQL = join(
  __dirname,
  '../../prisma/migrations/20261205120000_lift_record_logged_body_weight/migration.sql',
);
const PROBE = 'logged_body_weight_migrator_probe';

/**
 * The file's statements after its ADD COLUMN, which the test database already ran. Each Jest worker
 * has its own database (#1510), so nothing else holds these tables; the file's 40s lock timeout is
 * only cut to stay under the transaction's own timeout.
 */
const backfillStatements = (): string[] =>
  readFileSync(MIGRATION_SQL, 'utf8')
    .split('\n')
    .filter((line) => !line.trimStart().startsWith('--'))
    .join('\n')
    .split(';')
    .map((s) => s.trim())
    .filter((s) => s && !/^ALTER TABLE "lift_record" ADD COLUMN/.test(s))
    .map((s) => (/^SET LOCAL lock_timeout/i.test(s) ? "SET LOCAL lock_timeout = '20s'" : s));

class Rollback extends Error {}

describeOrSkip('20261205120000_lift_record_logged_body_weight backfill (#1613)', () => {
  let owner: PrismaClient;

  beforeAll(() => {
    owner = new PrismaClient({ datasources: { db: { url: OWNER_DATABASE_URL ?? '' } } });
  });
  afterAll(async () => {
    await owner.$disconnect();
  });

  it('fills only sets the logger could have stored as added load, with the weigh-in it read', async () => {
    const statements = backfillStatements();
    expect(statements.filter((s) => /^WITH\b[\s\S]*\bUPDATE "lift_record"/.test(s))).toHaveLength(1);

    try {
      await owner.$transaction(
        async (tx) => {
          const day = (d: string) => new Date(`${d}T00:00:00.000Z`);
          let setNum = 0;
          // Each set gets its own set number, so none collide on the natural key.
          const set = async (lift: string, fields: Record<string, unknown> = {}) => {
            setNum += 1;
            const row = await tx.liftRecord.create({
              data: {
                userId: USER,
                program: 'rpt',
                macrocycleNum: 1,
                workoutNum: 1,
                date: day('2026-04-20'),
                lift,
                setNum,
                weight: 30,
                reps: 8,
                ...fields,
              },
            });
            return row.id;
          };
          // One weigh-in per user and date, as 20261205100000_body_weight_per_lifter (#1627) leaves them.
          const weighIn = (userId: string, date: string, createdAt: string, weight = 180, unit = 'lbs') =>
            tx.bodyWeight.create({
              data: { userId, date: day(date), weight, unit, createdAt: new Date(createdAt) },
            });

          await weighIn(USER, '2026-04-20', '2026-04-20T18:00:00Z', 180);
          await weighIn(USER, '2026-04-23', '2026-04-23T18:00:00Z', 81.646627, 'kg');
          // A past weight entered long afterwards, as a history import would.
          await weighIn(USER, '2026-03-02', '2026-12-05T09:00:00Z');
          // Recorded 14 days and a half after its date, then exactly 15 days after.
          await weighIn(USER, '2026-05-01', '2026-05-15T12:00:00Z');
          await weighIn(USER, '2026-05-02', '2026-05-17T00:00:00Z');
          await weighIn(OTHER_USER, '2026-04-21', '2026-04-21T18:00:00Z');
          await weighIn(FOCUS_USER, '2026-04-20', '2026-04-20T18:00:00Z');
          await weighIn(FOCUS_USER, '2026-03-20', '2026-03-20T18:00:00Z');
          await weighIn(OTHER_POOL_USER, '2026-04-20', '2026-04-20T18:00:00Z');
          await weighIn(SHADOW_USER, '2026-04-20', '2026-04-20T18:00:00Z');
          await tx.macrocycle.create({
            data: { userId: USER, program: 'rpt', macrocycleNum: 2, startDate: day('2026-04-01'), status: 'completed', origin: 'imported' },
          });
          const custom = await tx.customLift.create({
            data: {
              userId: USER,
              name: 'Ring Dip',
              classification: 'compound',
              patterns: [],
              jointActions: [],
              isBodyweightComponent: true,
            },
          });
          // Flagged, but `Squat` is a reserved name, so `lookupLift` reads a set of it as the squat.
          await tx.customLift.create({
            data: {
              userId: USER,
              name: 'Squat',
              classification: 'compound',
              patterns: [],
              jointActions: [],
              isBodyweightComponent: true,
            },
          });
          // Legacy custom lifts holding catalog names without the bodyweight flag (#1555). `Pull-up`
          // isn't reserved, so the custom lift wins; `Dips` is, so the built-in does.
          for (const name of ['Pull-up', 'Dips']) {
            await tx.customLift.create({
              data: { userId: SHADOW_USER, name, classification: 'compound', patterns: [], jointActions: [] },
            });
          }
          const focusBlock = (userId: string, lift: string) =>
            tx.focusBlock.create({
              data: {
                userId,
                series: 'db-e2e-logged-bw',
                area: 'Triceps',
                period: 'monthly',
                align: 'calendar',
                start: day('2026-04-01'),
                selection: 'rules',
                overlap: 'swap',
                progression: 'double',
                priority: 1,
                timer: {},
                onEnd: 'prompt',
                pool: [{ lift }],
              },
            });
          await focusBlock(FOCUS_USER, 'dip');
          await focusBlock(OTHER_POOL_USER, 'back-squat');

          const filled = {
            dips: await set('Dips'),
            pullUpAlias: await set('Weighted Pull-ups'),
            customByName: await set('Ring Dip'),
            customById: await set(custom.id),
            kgWeighIn: await set('Chin-up', { date: day('2026-04-23') }),
            weighInOnDay14: await set('Dips', { date: day('2026-05-01') }),
            beforeFocusBlock: await set('Dips', { userId: FOCUS_USER, date: day('2026-03-20') }),
            nonBodyweightPool: await set('Dips', { userId: OTHER_POOL_USER }),
            reservedNameShadowed: await set('Dips', { userId: SHADOW_USER }),
          };
          const whole = {
            squat: await set('Squat'),
            lateWeighIn: await set('Dips', { date: day('2026-03-02') }),
            weighInOnDay15: await set('Dips', { date: day('2026-05-02') }),
            noWeighIn: await set('Chin-up', { date: day('2026-04-22') }),
            otherUsersWeighIn: await set('Chin-up', { date: day('2026-04-21') }),
            importedMacrocycle: await set('Dips', { macrocycleNum: 2 }),
            complex: await set('Dips', { complex: 'Bear', complexRound: 1 }),
            nonCycle: await set('Dips', { program: 'non-cycle' }),
            inBatch: await set('Chin-up', { workoutNum: 3 }),
            inBatchLaterOccurrence: await set('Chin-up', { workoutNum: 4, occurrence: 1 }),
            inLegacyBatch: await set('Chin-up', { workoutNum: 5 }),
            focusBlock: await set('Dips', { userId: FOCUS_USER }),
            shadowedName: await set('Pull-up', { userId: SHADOW_USER }),
          };
          // The key an import writes into `preImage`, so the SQL is checked against the real format.
          const keyOf = async (id: string) => liftRecordNaturalKey(await tx.liftRecord.findUniqueOrThrow({ where: { id } }));
          const created = { kind: 'created', wrote: { weight: 30, reps: 8, notes: '' } };
          await tx.importBatch.create({
            data: {
              userId: USER,
              program: 'rpt',
              destination: 'lift-records',
              preImage: {
                [await keyOf(whole.inBatch)]: created,
                [await keyOf(whole.inBatchLaterOccurrence)]: created,
              },
            },
          });
          // A batch from before #884 keys a row without its date (`parseLegacyLiftRecordNaturalKey`).
          const legacy = await tx.liftRecord.findUniqueOrThrow({ where: { id: whole.inLegacyBatch } });
          await tx.importBatch.create({
            data: {
              userId: USER,
              program: 'rpt',
              destination: 'lift-records',
              preImage: { [`${legacy.macrocycleNum}:${legacy.workoutNum}:${legacy.lift}:${legacy.setNum}`]: created },
            },
          });

          const [owner] = await tx.$queryRaw<{ tableowner: string }[]>`
            SELECT tableowner FROM pg_tables WHERE schemaname = current_schema() AND tablename = 'lift_record'`;
          if (!owner) throw new Error('lift_record has no owner in pg_tables');
          const { tableowner } = owner;
          await tx.$executeRawUnsafe(`CREATE ROLE "${PROBE}" NOSUPERUSER NOBYPASSRLS NOLOGIN`);
          await tx.$executeRawUnsafe(`GRANT "${tableowner}" TO "${PROBE}"`);
          await tx.$executeRawUnsafe(`SET LOCAL ROLE "${PROBE}"`);
          for (const statement of statements) await tx.$executeRawUnsafe(statement);
          await tx.$executeRawUnsafe('RESET ROLE');

          const values = async (ids: Record<string, string>) =>
            Object.fromEntries(
              await Promise.all(
                Object.entries(ids).map(async ([name, id]) => [
                  name,
                  (await tx.liftRecord.findUniqueOrThrow({ where: { id } })).loggedBodyWeight,
                ]),
              ),
            );
          const got = await values(filled);
          expect({ ...got, kgWeighIn: undefined }).toEqual({
            dips: 180,
            pullUpAlias: 180,
            customByName: 180,
            customById: 180,
            kgWeighIn: undefined,
            weighInOnDay14: 180,
            beforeFocusBlock: 180,
            nonBodyweightPool: 180,
            reservedNameShadowed: 180,
          });
          expect(got.kgWeighIn).toBeCloseTo(180, 4);
          expect(await values(whole)).toEqual(Object.fromEntries(Object.keys(whole).map((name) => [name, null])));

          const forced = await tx.$queryRaw<{ relname: string; relforcerowsecurity: boolean }[]>`
            SELECT relname, relforcerowsecurity FROM pg_class
            WHERE relnamespace = current_schema()::regnamespace
              AND relname IN ('body_weight', 'custom_lift', 'focus_block', 'import_batch', 'lift_record', 'macrocycle')
            ORDER BY relname`;
          expect(forced.every((t) => t.relforcerowsecurity)).toBe(true);
          expect(forced).toHaveLength(6);
          throw new Rollback();
        },
        { timeout: DB_E2E_HOOK_TIMEOUT_MS },
      );
    } catch (err) {
      // A failed assertion surfaces as itself, with its diff.
      if (err instanceof Rollback) return;
      throw err;
    }
    throw new Error('the backfill transaction committed');
    // Room for the transaction's full timeout, so Jest doesn't abandon it with its locks held.
  }, DB_E2E_HOOK_TIMEOUT_MS * 2);
});
