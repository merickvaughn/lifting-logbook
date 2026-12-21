// Real-Postgres E2E for training-max history's order (#908): entries on one date come back in a
// fixed order, the entry recorded last first. Postgres returns rows tied on the sort key in no
// fixed order, so only a real database shows the tiebreaker works. Runs as the restricted
// lifting_app role, inside a transaction with the RLS user set, as a request does. Each test has
// its own user, so no test depends on another's rows.
import { PrismaClient } from '@prisma/client';
import { TrainingMaxHistoryEntry } from '@lifting-logbook/core';
import { PrismaTrainingMaxHistoryRepository } from './training-max-history.repository';

const APP_ROLE_URL = process.env.LIFTING_TC_DATABASE_URL;
const OWNER_TC_URL = process.env.LIFTING_TC_OWNER_DATABASE_URL;
const describeOrSkip = APP_ROLE_URL && OWNER_TC_URL ? describe : describe.skip;
// Only read inside the guarded describe, where both are set.
const OWNER_URL = OWNER_TC_URL ?? '';
const APP_DB_URL = APP_ROLE_URL ?? '';
// See rls.db.e2e.spec.ts: a contended Windows run can pass Jest's 5s default hook timeout (#567).
const DB_E2E_HOOK_TIMEOUT_MS = 30_000;
const PROGRAM = 'rpt';
const DAY = new Date('2026-12-01T00:00:00Z');

const entry = (weight: number): Omit<TrainingMaxHistoryEntry, 'id'> => ({
  lift: 'Squat',
  weight,
  reps: 1,
  date: DAY,
  isPR: false,
  source: 'program',
  goalMet: false,
});

describeOrSkip('PrismaTrainingMaxHistoryRepository order (DB e2e, #908)', () => {
  let owner: PrismaClient;
  let appDb: PrismaClient;
  let userCount = 0;
  let userId = '';

  const asUser = <T>(body: (repo: PrismaTrainingMaxHistoryRepository, tx: PrismaClient) => Promise<T>): Promise<T> =>
    appDb.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.current_user_id', ${userId}, true)`;
      // The repository takes the client type; a request hands it a transaction the same way.
      return body(new PrismaTrainingMaxHistoryRepository(tx as PrismaClient, userId), tx as PrismaClient);
    });

  beforeAll(async () => {
    owner = new PrismaClient({ datasources: { db: { url: OWNER_URL } } });
    appDb = new PrismaClient({ datasources: { db: { url: APP_DB_URL } } });
  }, DB_E2E_HOOK_TIMEOUT_MS);

  beforeEach(() => {
    userId = `tm-history-order-e2e-${process.pid}-${++userCount}`;
  });

  afterAll(async () => {
    await owner?.trainingMaxHistory.deleteMany({ where: { userId: { startsWith: `tm-history-order-e2e-${process.pid}-` } } });
    await owner?.$disconnect();
    await appDb?.$disconnect();
  }, DB_E2E_HOOK_TIMEOUT_MS);

  it('returns entries on one date with the one recorded last first, whatever order the rows are stored in', async () => {
    // Two rows from one createMany share their createdAt; the third is written later.
    await asUser((repo) => repo.appendHistoryEntries(PROGRAM, [entry(100), entry(105)]));
    await asUser((repo) => repo.appendHistoryEntries(PROGRAM, [entry(110)]));
    // Editing the oldest entry writes its row again, at the end of the table, so the stored order
    // is no longer the order the entries were recorded in.
    const [oldest] = (await asUser((repo) => repo.getHistory(PROGRAM))).filter((e) => e.weight === 100);
    if (oldest === undefined) throw new Error('the first entry was not stored');
    await asUser((repo) => repo.updateHistoryEntry(PROGRAM, oldest.id, { isPR: true }));

    // With an index on (date, seq), Postgres may read it backwards and return seq order whatever
    // the query asks. Reading the table and sorting instead returns tied rows in stored order, so
    // only the query's own tiebreaker can give the recorded order.
    const weights = (
      await asUser(async (repo, tx) => {
        await tx.$executeRaw`SELECT set_config('enable_indexscan', 'off', true), set_config('enable_bitmapscan', 'off', true)`;
        return repo.getHistory(PROGRAM);
      })
    ).map((e) => e.weight);
    expect(weights).toEqual([110, 105, 100]);
  });
});
