// Real-Postgres E2E for the sets export's per-part reads (#1341). A part request plans the split
// from `readLiftRecordGroups` and reads its rows with `skip`/`take`, so its parts are right only
// if Postgres counts and orders rows the way the split does. The in-memory e2e can't show that.
// Runs as the restricted lifting_app role, inside a transaction with the RLS user set, as a
// request does.
import { PrismaClient } from '@prisma/client';
import { LiftRecordExportRow } from '@lifting-logbook/core/csv';
import { exportParts, groupsOf, planParts, readsOf } from '../../data-export/lift-record-export';
import { LiftRecordExportFilter, LiftRecordGroup } from '../../ports/IUserDataExportRepository';
import { PrismaUserDataExportRepository } from './user-data-export.repository';

const APP_ROLE_URL = process.env.LIFTING_TC_DATABASE_URL;
const OWNER_TC_URL = process.env.LIFTING_TC_OWNER_DATABASE_URL;
const describeOrSkip = APP_ROLE_URL && OWNER_TC_URL ? describe : describe.skip;
// Only read inside the guarded describe, where both are set.
const OWNER_URL = OWNER_TC_URL ?? '';
const APP_DB_URL = APP_ROLE_URL ?? '';
// See rls.db.e2e.spec.ts: a contended Windows run can pass Jest's 5s default hook timeout (#567).
const DB_E2E_HOOK_TIMEOUT_MS = 30_000;
const TEST_TIMEOUT_MS = 30_000;

const day = (ymd: string) => new Date(`${ymd}T00:00:00.000Z`);
// Mixed case, so a cut falls between lifts Postgres's collation orders.
const LIFTS = ['Squat', 'bench press', 'Bench Press', 'Deadlift'];

/** Two occurrences of each lift, three sets each, in one workout on `date`. */
const workout = (program: string, macrocycleNum: number, workoutNum: number, date: string) =>
  LIFTS.flatMap((lift) =>
    [0, 1].flatMap((occurrence) =>
      [1, 2, 3].map((setNum) => ({ program, macrocycleNum, workoutNum, date: day(date), lift, occurrence, setNum })),
    ),
  );

// 24 sets a workout. Two cycle macrocycles that start the same day, a later one, and non-cycle
// workouts, the first of them spread over two days with another workout between.
const HISTORY = [
  ...workout('rpt', 1, 1, '2026-01-01'),
  ...workout('rpt', 1, 2, '2026-01-03'),
  ...workout('rpt', 1, 3, '2026-01-05'),
  ...workout('5-3-1', 1, 1, '2026-01-01'),
  ...workout('rpt', 2, 1, '2026-02-01'),
  ...workout('rpt', 2, 2, '2026-02-03'),
  ...workout('non-cycle', 0, 1, '2026-03-01').slice(0, 12),
  ...workout('non-cycle', 0, 1, '2026-03-05').slice(12),
  ...workout('non-cycle', 0, 2, '2026-03-02'),
  // Small, so at a limit of 20 it joins the end of workout 2 cut 20 + 4.
  ...workout('non-cycle', 0, 3, '2026-03-07').slice(0, 6),
];

const identity = (r: LiftRecordExportRow) =>
  JSON.stringify([r.program, r.macrocycleNum, r.workoutNum, r.date.toISOString(), r.lift, r.occurrence, r.setNum]);
const groupKey = (g: LiftRecordGroup) =>
  JSON.stringify([g.program, g.macrocycleNum, g.workoutNum, g.rows, g.first.toISOString()]);

describeOrSkip('PrismaUserDataExportRepository part reads (#1341, e2e, lifting_app role)', () => {
  let owner: PrismaClient;
  let appDb: PrismaClient;
  const userId = `user-data-export-e2e-${process.pid}`;

  const asUser = <T>(body: (repo: PrismaUserDataExportRepository) => Promise<T>): Promise<T> =>
    appDb.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.current_user_id', ${userId}, true)`;
      return body(new PrismaUserDataExportRepository(tx, userId));
    });

  beforeAll(async () => {
    owner = new PrismaClient({ datasources: { db: { url: OWNER_URL } } });
    appDb = new PrismaClient({ datasources: { db: { url: APP_DB_URL } } });
    await owner.liftRecord.deleteMany({ where: { userId } });
    await owner.liftRecord.createMany({ data: HISTORY.map((r) => ({ ...r, userId, weight: 100, reps: 5 })) });
  }, DB_E2E_HOOK_TIMEOUT_MS);

  afterAll(async () => {
    await owner.liftRecord.deleteMany({ where: { userId } });
    await owner.$disconnect();
    await appDb.$disconnect();
  });

  const filters: [string, LiftRecordExportFilter][] = [
    ['no filter', {}],
    ['a date range', { from: day('2026-01-03'), to: day('2026-03-02') }],
    ['one program', { program: 'rpt' }],
  ];

  it.each(filters)('counts each workout as the full read does, for %s', async (_name, filter) => {
    const { groups, all } = await asUser(async (repo) => ({
      groups: await repo.readLiftRecordGroups(filter),
      all: await repo.readLiftRecords(filter),
    }));
    expect(all.length).toBeGreaterThan(0);
    expect(groups.map(groupKey).sort()).toEqual(groupsOf(all).map(groupKey).sort());
  }, TEST_TIMEOUT_MS);

  // 7 and 20 cut macrocycles and the 24-set workouts; 50 cuts only between them.
  it.each(filters.flatMap(([name, filter]) => [7, 20, 50].map((maxRows) => [name, maxRows, filter] as const)))(
    'reads each part as the split of the full read has it, for %s and a limit of %i',
    async (_name, maxRows, filter) => {
      const { expected, planned } = await asUser(async (repo) => {
        const expected = exportParts(await repo.readLiftRecords(filter), [], maxRows);
        const planned = [];
        for (const part of planParts(await repo.readLiftRecordGroups(filter), maxRows)) {
          const rows = [];
          for (const read of readsOf(part)) rows.push(...(await repo.readLiftRecords({ ...filter, ...read.filter }, read.slice)));
          planned.push(rows);
        }
        return { expected, planned };
      });
      expect(planned.length).toBeGreaterThan(1);
      expect(planned.map((rows) => rows.map(identity).sort())).toEqual(expected.map((rows) => rows.map(identity).sort()));
    },
    TEST_TIMEOUT_MS,
  );
});
