// Real-Postgres E2E for the two reads the macrocycle dashboard's weekly set counts use (#1019): the
// grouped logged-set count, which Postgres groups and counts, and the macrocycle-wide lift-override
// read, which keeps each workout's write order. Runs as the restricted lifting_app role, inside a
// transaction with the RLS user set, as a request does, so another user's rows must not count.
import { PrismaClient } from '@prisma/client';
import { PrismaLiftRecordRepository } from './lift-record.repository';
import { PrismaWorkoutLiftOverrideRepository } from './workout-lift-override.repository';

const APP_ROLE_URL = process.env.LIFTING_TC_DATABASE_URL;
const OWNER_TC_URL = process.env.LIFTING_TC_OWNER_DATABASE_URL;
const describeOrSkip = APP_ROLE_URL && OWNER_TC_URL ? describe : describe.skip;
// Only read inside the guarded describe, where both are set.
const OWNER_URL = OWNER_TC_URL ?? '';
const APP_DB_URL = APP_ROLE_URL ?? '';
// See rls.db.e2e.spec.ts: a contended Windows run can pass Jest's 5s default hook timeout (#567).
const DB_E2E_HOOK_TIMEOUT_MS = 30_000;
const TEST_TIMEOUT_MS = 30_000;

const PROGRAM = 'rpt';
const day = new Date('2026-01-05T00:00:00.000Z');
const nextDay = new Date('2026-01-06T00:00:00.000Z');

describeOrSkip('Dashboard set-count reads (#1019, e2e, lifting_app role)', () => {
  let owner: PrismaClient;
  let appDb: PrismaClient;
  const userId = `dashboard-volume-e2e-${process.pid}`;
  const otherUser = `${userId}-other`;

  // The repositories take a PrismaClient; the request transaction stands in for one, as in
  // rls.db.e2e.spec.ts.
  const asUser = <T>(body: (tx: PrismaClient) => Promise<T>): Promise<T> =>
    appDb.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.current_user_id', ${userId}, true)`;
      return body(tx as unknown as PrismaClient);
    });

  const set = (user: string, workoutNum: number, lift: string, setNum: number, extra: Record<string, unknown> = {}) => ({
    userId: user,
    program: PROGRAM,
    macrocycleNum: 1,
    workoutNum,
    date: day,
    lift,
    setNum,
    weight: 100,
    reps: 5,
    ...extra,
  });

  const clean = async () => {
    for (const user of [userId, otherUser]) {
      await owner.liftRecord.deleteMany({ where: { userId: user } });
      await owner.workoutLiftOverride.deleteMany({ where: { userId: user } });
    }
  };

  beforeAll(async () => {
    owner = new PrismaClient({ datasources: { db: { url: OWNER_URL } } });
    appDb = new PrismaClient({ datasources: { db: { url: APP_DB_URL } } });
    await clean();
    await owner.liftRecord.createMany({
      data: [
        // Logged over two days: the first day counts, within one SQL group and across folded ones.
        set(userId, 1, 'Squat', 1, { date: nextDay }),
        set(userId, 1, 'Squat', 2),
        set(userId, 1, 'Squat', 3, { occurrence: 1 }),
        set(userId, 1, 'Squat', 4, { complex: 'Bear', complexRound: 1, date: nextDay }),
        // Another complex's set joins the same in-complex count.
        set(userId, 1, 'Squat', 5, { complex: 'Wolf', complexRound: 2 }),
        // A complex with no round isn't a complex set, as on the workout page.
        set(userId, 1, 'Squat', 6, { complex: 'Bear', date: nextDay }),
        set(userId, 2, 'Bench Press', 1),
        // Another macrocycle's set, and another user's, count for neither.
        { ...set(userId, 1, 'Squat', 9), macrocycleNum: 2 },
        set(otherUser, 1, 'Squat', 1),
      ],
    });
    // Written in this order; the read must keep it.
    for (const row of [
      { workoutNum: 2, lift: 'Bench Press', action: 'replace', replacedBy: 'Dip', replacedByOccurrence: 0 },
      { workoutNum: 1, lift: 'Squat', action: 'remove', occurrence: 1 },
      { workoutNum: 1, lift: 'Chin-up', action: 'add' },
    ]) {
      await owner.workoutLiftOverride.create({ data: { userId, program: PROGRAM, macrocycleNum: 1, ...row } });
    }
    await owner.workoutLiftOverride.create({
      data: { userId: otherUser, program: PROGRAM, macrocycleNum: 1, workoutNum: 1, lift: 'Squat', action: 'remove' },
    });
  }, DB_E2E_HOOK_TIMEOUT_MS);

  afterAll(async () => {
    await clean();
    await owner.$disconnect();
    await appDb.$disconnect();
  });

  it('counts the macrocycle’s sets per workout, stored lift occurrence and complex', async () => {
    const counts = await asUser((tx) => new PrismaLiftRecordRepository(tx, userId).getLoggedSetCounts(PROGRAM, 1));
    const sorted = [...counts].sort(
      (a, b) => a.workoutNum - b.workoutNum || a.occurrence - b.occurrence || Number(a.inComplex) - Number(b.inComplex),
    );
    expect(sorted).toEqual([
      { workoutNum: 1, lift: 'Squat', occurrence: 0, inComplex: false, sets: 3, firstDate: day },
      { workoutNum: 1, lift: 'Squat', occurrence: 0, inComplex: true, sets: 2, firstDate: day },
      { workoutNum: 1, lift: 'Squat', occurrence: 1, inComplex: false, sets: 1, firstDate: day },
      { workoutNum: 2, lift: 'Bench Press', occurrence: 0, inComplex: false, sets: 1, firstDate: day },
    ]);
  }, TEST_TIMEOUT_MS);

  it('reads every workout’s overrides in the macrocycle, each in write order', async () => {
    const byWorkout = await asUser((tx) =>
      new PrismaWorkoutLiftOverrideRepository(tx, userId).getOverridesForMacrocycle(PROGRAM, 1),
    );
    expect([...byWorkout.keys()].sort()).toEqual([1, 2]);
    expect(byWorkout.get(1)?.map((o) => [o.action, o.lift])).toEqual([
      ['remove', 'Squat'],
      ['add', 'Chin-up'],
    ]);
    expect(byWorkout.get(1)?.[0]).toMatchObject({ occurrence: 1 });
    expect(byWorkout.get(2)).toEqual([
      expect.objectContaining({ action: 'replace', lift: 'Bench Press', replacedBy: 'Dip', replacedByOccurrence: 0 }),
    ]);
  }, TEST_TIMEOUT_MS);
});
