// The renumbering runbook functions run as an owner that FORCE ROW LEVEL SECURITY binds (#1237).
//
// The production migrator owns the tables but isn't superuser or BYPASSRLS, so with FORCE on and
// app.current_user_id unset it sees no rows. The other DB suites' owner is a superuser, which FORCE
// never binds, so a runbook function that forgot to turn FORCE off would pass them (PR #1231).
// Here every call runs as a NOSUPERUSER NOBYPASSRLS role that owns the tables through INHERIT
// membership in their owner, so it can still run the functions' ALTER TABLEs.
//
// Those ALTER TABLEs take ACCESS EXCLUSIVE locks, and the functions change every user's rows, so
// the suite clones a database of its own from the migrated template. Jest's global teardown drops
// it, not this suite: DROP DATABASE forces a checkpoint, too slow for an afterAll (#2115).
import { Prisma, PrismaClient } from '@prisma/client';
import { Client } from 'pg';
import { forcedRlsNames } from '../../jest.worker-db';

const TEMPLATE_URL = process.env.LIFTING_TC_TEMPLATE_DATABASE_URL;
const WORKER_OWNER_URL = process.env.LIFTING_TC_OWNER_DATABASE_URL;
const describeOrSkip = TEMPLATE_URL && WORKER_OWNER_URL ? describe : describe.skip;

// See #567: full-suite Windows runs can push a hook past Jest's 5s default.
const DB_E2E_HOOK_TIMEOUT_MS = 30_000;

const PROGRAM = '5-3-1';
const USER = 'runbook-forced-rls-user';
const OTHER = 'runbook-forced-rls-other';

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

/** Runs `sql` on the server's maintenance database, which no suite uses. */
async function onMaintenance(url: string, sql: string[]): Promise<void> {
  const maintenance = new URL(url);
  maintenance.pathname = '/postgres';
  const client = new Client({ connectionString: maintenance.toString() });
  await client.connect();
  try {
    for (const statement of sql) await client.query(statement);
  } finally {
    await client.end();
  }
}

describeOrSkip('renumbering runbook functions as an owner FORCE ROW LEVEL SECURITY binds (#1237)', () => {
  // Jest runs a skipped describe's callback to collect its tests, so nothing here may parse the
  // URLs, which are unset when the suite is skipped (#2135). beforeAll sets these instead.
  let template: URL;
  let dbName: string;
  let role: string;
  let dbUrl: URL;
  let owner: PrismaClient;

  /** Runs `sql` as the bound role, in a transaction of its own. */
  const asMigrator = <T>(sql: Prisma.Sql) =>
    owner.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(`SET LOCAL ROLE "${role}"`);
      return tx.$queryRaw<T>(sql);
    });

  /** The tables with row-level security whose FORCE is off; none, after every runbook call. */
  const unforced = async () =>
    (
      await owner.$queryRaw<{ relname: string }[]>`
        SELECT relname FROM pg_class
        WHERE relnamespace = current_schema()::regnamespace AND relkind = 'r' AND relrowsecurity AND NOT relforcerowsecurity
        ORDER BY relname`
    ).map((t) => t.relname);

  const numbersOf = async (userId: string) =>
    (
      await owner.macrocycle.findMany({ where: { userId }, orderBy: { startDate: 'asc' } })
    ).map((m) => ({ num: m.macrocycleNum, backfillNumber: m.backfillNumber }));
  const setsOf = async (userId: string) =>
    (await owner.liftRecord.findMany({ where: { userId }, orderBy: { date: 'asc' } })).map((r) => r.macrocycleNum);

  beforeAll(async () => {
    template = new URL(TEMPLATE_URL ?? '');
    const worker = new URL(WORKER_OWNER_URL ?? '');
    // Named after this worker's database, so worktrees sharing one server don't collide.
    ({ database: dbName, role } = forcedRlsNames(decodeURIComponent(worker.pathname.slice(1))));
    dbUrl = new URL(worker.toString());
    dbUrl.pathname = `/${dbName}`;

    // Global setup already dropped any left by an earlier run (createWorkerDatabases), so these
    // drops normally find nothing and force no checkpoint. They stay so the suite never fails on
    // a leftover.
    const templateName = decodeURIComponent(template.pathname.slice(1));
    await onMaintenance(template.toString(), [
      `DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`,
      `DROP ROLE IF EXISTS "${role}"`,
      `CREATE DATABASE "${dbName}" TEMPLATE "${templateName}"`,
    ]);
    owner = new PrismaClient({ datasources: { db: { url: dbUrl.toString() } } });
    const [table] = await owner.$queryRaw<{ tableowner: string }[]>`
      SELECT tableowner FROM pg_tables WHERE schemaname = current_schema() AND tablename = 'macrocycle'`;
    if (!table) throw new Error('The migrated database has no macrocycle table');
    const { tableowner } = table;
    await owner.$executeRawUnsafe(`CREATE ROLE "${role}" NOSUPERUSER NOBYPASSRLS NOLOGIN INHERIT`);
    await owner.$executeRawUnsafe(`GRANT "${tableowner}" TO "${role}"`);

    // USER's history, stored out of date order: legacy 1 starts in March, legacy 2 in January,
    // and the live macrocycle 3, on the dashboard, in May. Seeded as the superuser owner.
    const legacy = (macrocycleNum: number, start: string) => ({
      userId: USER, program: PROGRAM, macrocycleNum, startDate: day(start), status: 'unknown', origin: 'legacy',
    });
    await owner.macrocycle.createMany({
      data: [
        legacy(1, '2026-03-02'),
        legacy(2, '2026-01-05'),
        { userId: USER, program: PROGRAM, macrocycleNum: 3, startDate: day('2026-05-04'), status: 'in-progress', origin: 'live' },
        // OTHER: an open live macrocycle no dashboard points at, and one the backfill closed.
        { userId: OTHER, program: PROGRAM, macrocycleNum: 1, startDate: day('2026-01-05'), status: 'in-progress', origin: 'live' },
        {
          userId: OTHER, program: PROGRAM, macrocycleNum: 2, startDate: day('2026-03-02'), endDate: day('2026-04-27'),
          status: 'completed', origin: 'live', backfillClosedAt: new Date(),
        },
      ],
    });
    await owner.macrocycleDashboard.create({
      data: {
        userId: USER, program: PROGRAM, macrocycleUnit: 'week', macrocycleNum: 3, macrocycleDate: day('2026-05-04'),
        sheetName: PROGRAM, macrocycleStartWeekday: 'Monday',
      },
    });
    const set = (macrocycleNum: number, date: string) => ({
      userId: USER, program: PROGRAM, macrocycleNum, workoutNum: 1, date: day(date), lift: 'Squat', setNum: 1, weight: 100, reps: 5,
    });
    await owner.liftRecord.createMany({ data: [set(1, '2026-03-02'), set(2, '2026-01-05'), set(3, '2026-05-04')] });
  }, DB_E2E_HOOK_TIMEOUT_MS);

  afterAll(async () => {
    await owner?.$disconnect().catch(() => undefined);
  }, DB_E2E_HOOK_TIMEOUT_MS);

  it('runs as a role that is neither superuser nor BYPASSRLS, which FORCE hides every row from', async () => {
    const [who] = await asMigrator<{ rolsuper: boolean; rolbypassrls: boolean; seen: bigint }[]>(Prisma.sql`
      SELECT rolsuper, rolbypassrls, (SELECT count(*) FROM "macrocycle") AS seen
      FROM pg_roles WHERE rolname = current_user`);
    expect(who).toEqual({ rolsuper: false, rolbypassrls: false, seen: BigInt(0) });
    expect(await unforced()).toEqual([]);
  });

  it("macrocycle_runbook_renumber moves the user's numbers by start date and leaves FORCE on", async () => {
    const moved = await asMigrator<{ moved: number }[]>(Prisma.sql`SELECT "macrocycle_runbook_renumber"(${USER}) AS moved`);

    expect(moved).toEqual([{ moved: 2 }]);
    expect(await numbersOf(USER)).toEqual([
      { num: 1, backfillNumber: 2 },
      { num: 2, backfillNumber: 1 },
      { num: 3, backfillNumber: 3 },
    ]);
    expect(await setsOf(USER)).toEqual([1, 2, 3]);
    expect(await unforced()).toEqual([]);
  }, DB_E2E_HOOK_TIMEOUT_MS);

  it('macrocycle_runbook_report counts what the renumbering changed and leaves FORCE on', async () => {
    const report = await asMigrator<unknown[]>(Prisma.sql`SELECT * FROM "macrocycle_runbook_report"()`);

    expect(report).toEqual([
      {
        renumbered: BigInt(2),
        open_live_off_dashboard: BigInt(1),
        recorded: BigInt(3),
        closed: [{ userId: OTHER, program: PROGRAM, macrocycleNum: 2, status: 'completed', endDate: '2026-04-27' }],
      },
    ]);
    expect(await unforced()).toEqual([]);
  }, DB_E2E_HOOK_TIMEOUT_MS);

  it("macrocycle_runbook_reverse puts back the user's recorded numbers and leaves FORCE on", async () => {
    const moved = await asMigrator<{ moved: number }[]>(Prisma.sql`SELECT "macrocycle_runbook_reverse"(${USER}) AS moved`);

    expect(moved).toEqual([{ moved: 2 }]);
    expect(await numbersOf(USER)).toEqual([
      { num: 2, backfillNumber: 2 },
      { num: 1, backfillNumber: 1 },
      { num: 3, backfillNumber: 3 },
    ]);
    expect(await setsOf(USER)).toEqual([2, 1, 3]);
    expect(await unforced()).toEqual([]);
  }, DB_E2E_HOOK_TIMEOUT_MS);

  it('macrocycle_runbook_reverse refuses a macrocycle with no backfillNumber and leaves FORCE on', async () => {
    await owner.macrocycle.create({
      data: { userId: USER, program: PROGRAM, macrocycleNum: 4, startDate: day('2026-07-06'), status: 'unknown', origin: 'legacy' },
    });

    await expect(asMigrator(Prisma.sql`SELECT "macrocycle_runbook_reverse"(${USER})`)).rejects.toThrow(
      /Macrocycle 4 of program 5-3-1 for user runbook-forced-rls-user has no backfillNumber/,
    );
    expect(await unforced()).toEqual([]);
  }, DB_E2E_HOOK_TIMEOUT_MS);
});
