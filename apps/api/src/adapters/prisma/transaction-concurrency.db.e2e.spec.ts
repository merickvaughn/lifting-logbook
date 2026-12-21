// Real-Postgres E2E for concurrent calls on one interactive transaction (#1335). Each request
// runs its queries on the one transaction client RlsInterceptor opens, and services read with
// Promise.all on it (macrocycle-generation.service.ts). Prisma 5 queues such calls on the
// transaction's connection; this fails if an upgrade refuses them instead. Runs as the
// restricted lifting_app role with the RLS user set, as a request does.
import { PrismaClient } from '@prisma/client';

const APP_ROLE_URL = process.env.LIFTING_TC_DATABASE_URL;
const describeOrSkip = APP_ROLE_URL ? describe : describe.skip;
// Only read inside the guarded describe, where it is set.
const APP_DB_URL = APP_ROLE_URL ?? '';
// See rls.db.e2e.spec.ts: a contended Windows run can pass Jest's 5s default hook timeout (#567).
const DB_E2E_HOOK_TIMEOUT_MS = 30_000;
const RUNS = 10;

describeOrSkip('concurrent calls on one interactive transaction (DB e2e, #1335)', () => {
  let appDb: PrismaClient;
  const userId = `tx-concurrency-e2e-${process.pid}`;

  /** Runs `body` on a transaction scoped to this test's user, as a request does. */
  const asUser = <T>(body: (tx: PrismaClient) => Promise<T>): Promise<T> =>
    appDb.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.current_user_id', ${userId}, true)`;
      // The repositories take the client type; a request hands them a transaction the same way.
      return body(tx as PrismaClient);
    });

  beforeAll(() => {
    appDb = new PrismaClient({ datasources: { db: { url: APP_DB_URL } } });
  });

  afterAll(async () => {
    await appDb?.$disconnect();
  }, DB_E2E_HOOK_TIMEOUT_MS);

  it('answers reads started together', async () => {
    for (let run = 0; run < RUNS; run++) {
      const results = await asUser((tx) =>
        Promise.all([
          tx.trainingMax.findMany({ where: { userId } }),
          tx.liftRecord.findMany({ where: { userId } }),
          tx.macrocycle.findMany({ where: { userId } }),
          tx.userSettings.findMany({ where: { userId } }),
        ]),
      );
      expect(results.map((rows) => rows.length)).toEqual([0, 0, 0, 0]);
    }
  });

  it('runs writes started together', async () => {
    for (let run = 0; run < RUNS; run++) {
      const counts = await asUser((tx) =>
        Promise.all([
          tx.trainingMax.deleteMany({ where: { userId } }),
          tx.liftRecord.deleteMany({ where: { userId } }),
          tx.macrocycleScheduledWorkout.deleteMany({ where: { userId } }),
          tx.macrocycleDashboard.deleteMany({ where: { userId } }),
        ]),
      );
      expect(counts.map((c) => c.count)).toEqual([0, 0, 0, 0]);
    }
  });
});
