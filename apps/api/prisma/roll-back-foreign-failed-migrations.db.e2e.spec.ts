// Real-Postgres E2E for the staging migrate job's pre-step (#1522): a failed migration that
// another branch left in _prisma_migrations makes `prisma migrate deploy` fail with P3009 until
// the pre-step marks it rolled back. Runs the real Prisma CLI against this worker's database,
// which jest.global-setup.js migrated (Testcontainers locally; CI passthrough).
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { PrismaClient } from '@prisma/client';
import {
  PRISMA_MIGRATE_LOCK_KEY,
  localMigrationNames,
  resolveRolledBack,
  rollBackForeignFailedMigrations,
} from './roll-back-foreign-failed-migrations';

const OWNER_DATABASE_URL = process.env.LIFTING_TC_OWNER_DATABASE_URL;
const describeOrSkip = OWNER_DATABASE_URL ? describe : describe.skip;
// Only read inside the guarded describe, so the '' fallback never runs (as in rls.db.e2e.spec.ts).
const OWNER_URL = OWNER_DATABASE_URL ?? '';

// Each test runs the Prisma CLI up to three times; a contended Windows run is slow (#567, #1329).
const DB_E2E_TIMEOUT_MS = 120_000;
const CLI_TIMEOUT_MS = 30_000;

// Marks this suite's rows so cleanup removes only them.
const MARKER = 'roll-back-foreign-failed-migrations e2e';
const FOREIGN = '29991231000000_other_branch_e2e';

describeOrSkip('Staging migrate pre-step (#1522, e2e)', () => {
  let owner: PrismaClient;
  const env = () => ({ ...process.env, DATABASE_URL: OWNER_URL });

  function migrateDeploy() {
    const result = spawnSync(
      process.execPath,
      [require.resolve('prisma/build/index.js'), 'migrate', 'deploy', `--schema=${path.join(__dirname, 'schema.prisma')}`],
      // spawnSync blocks the worker, so Jest's own timeout can't stop a hung CLI.
      { env: env(), encoding: 'utf8', timeout: CLI_TIMEOUT_MS },
    );
    expect(result.error).toBeUndefined();
    return { status: result.status, output: `${result.stdout}${result.stderr}` };
  }

  /**
   * Waits until no session in this database holds Prisma Migrate's lock. The schema engine never
   * unlocks it: the lock goes when Postgres ends the engine's session, which can come after
   * `migrate deploy` has exited. In a loaded run the pre-step then saw the lock and, as it should
   * while a migration may be running, rolled nothing back (#2152).
   */
  async function waitForMigrateLockRelease() {
    const deadline = Date.now() + CLI_TIMEOUT_MS;
    for (;;) {
      const [lock] = await owner.$queryRaw<{ held: boolean }[]>`
        SELECT EXISTS (
          SELECT 1 FROM pg_locks
          WHERE locktype = 'advisory' AND classid = 0 AND objid = ${PRISMA_MIGRATE_LOCK_KEY} AND objsubid = 1
            AND database = (SELECT oid FROM pg_database WHERE datname = current_database())
        ) AS held`;
      if (!lock?.held) return;
      if (Date.now() > deadline) throw new Error(`Prisma Migrate's lock was still held ${CLI_TIMEOUT_MS} ms after migrate deploy exited`);
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }

  async function insertFailedRow(name: string, startedAt: Date) {
    await owner.$executeRaw`
      INSERT INTO _prisma_migrations (id, checksum, migration_name, logs, started_at, applied_steps_count)
      VALUES (${randomUUID()}, 'e2e', ${name}, ${MARKER}, ${startedAt}, 0)`;
  }

  beforeAll(async () => {
    owner = new PrismaClient({ datasources: { db: { url: OWNER_URL } } });
    await owner.$connect();
  }, DB_E2E_TIMEOUT_MS);

  afterEach(async () => {
    await owner.$executeRaw`DELETE FROM _prisma_migrations WHERE logs = ${MARKER}`;
  });

  afterAll(async () => {
    await owner?.$disconnect();
  });

  it(
    "unblocks migrate deploy when another branch's migration failed",
    async () => {
      await insertFailedRow(FOREIGN, new Date(Date.now() - 60 * 60 * 1000));

      const blocked = migrateDeploy();
      expect(blocked.status).not.toBe(0);
      expect(blocked.output).toContain('P3009');
      await waitForMigrateLockRelease();

      const names = await rollBackForeignFailedMigrations({
        prisma: owner,
        resolve: (name) => resolveRolledBack(name, env()),
        log: () => undefined,
      });
      expect(names).toEqual([FOREIGN]);

      const after = await owner.$queryRaw<{ rolled_back_at: Date | null }[]>`
        SELECT rolled_back_at FROM _prisma_migrations WHERE migration_name = ${FOREIGN}`;
      expect(after).toHaveLength(1);
      expect(after[0]?.rolled_back_at).not.toBeNull();

      const unblocked = migrateDeploy();
      expect(unblocked.output).not.toContain('P3009');
      expect(unblocked.status).toBe(0);
    },
    DB_E2E_TIMEOUT_MS,
  );

  it(
    "leaves this build's own failed migration in place",
    async () => {
      const own = [...localMigrationNames()].sort().pop() ?? '';
      expect(own).not.toBe('');
      await insertFailedRow(own, new Date(Date.now() - 60 * 60 * 1000));
      const resolve = jest.fn();

      const names = await rollBackForeignFailedMigrations({ prisma: owner, resolve, log: () => undefined });

      expect(names).toEqual([]);
      expect(resolve).not.toHaveBeenCalled();
    },
    DB_E2E_TIMEOUT_MS,
  );

  it(
    "touches nothing while another session holds Prisma Migrate's advisory lock",
    async () => {
      await insertFailedRow(FOREIGN, new Date(Date.now() - 60 * 60 * 1000));
      const resolve = jest.fn();
      const other = new PrismaClient({ datasources: { db: { url: OWNER_URL } } });
      try {
        // The transaction keeps one connection, so the lock is held while the pre-step looks.
        const names = await other.$transaction(async (tx) => {
          // $executeRaw, because Prisma can't read back the void the lock function returns.
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(${PRISMA_MIGRATE_LOCK_KEY}::bigint)`;
          return rollBackForeignFailedMigrations({ prisma: owner, resolve, log: () => undefined });
        });
        expect(names).toEqual([]);
        expect(resolve).not.toHaveBeenCalled();
      } finally {
        await other.$disconnect();
      }
    },
    DB_E2E_TIMEOUT_MS,
  );

  it(
    "isn't stopped by Prisma Migrate's lock held in another database on the server (#2152)",
    async () => {
      await insertFailedRow(FOREIGN, new Date(Date.now() - 60 * 60 * 1000));
      const resolve = jest.fn();
      // Staging's two databases share one instance (#1540); `postgres` stands in for the other.
      const elsewhere = new URL(OWNER_URL);
      elsewhere.pathname = '/postgres';
      const other = new PrismaClient({ datasources: { db: { url: elsewhere.toString() } } });
      try {
        const names = await other.$transaction(async (tx) => {
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(${PRISMA_MIGRATE_LOCK_KEY}::bigint)`;
          return rollBackForeignFailedMigrations({ prisma: owner, resolve, log: () => undefined });
        });
        expect(names).toEqual([FOREIGN]);
        expect(resolve).toHaveBeenCalledWith(FOREIGN);
      } finally {
        await other.$disconnect();
      }
    },
    DB_E2E_TIMEOUT_MS,
  );
});
