// Real-Postgres E2E for the idempotency key repository (#1662): a key saved in a transaction that
// rolls back is gone, and a second request with a key waits for the first one's transaction, then
// sees what it committed. Runs as the restricted lifting_app role, inside a transaction with the
// RLS user set, as a request does. Each test has its own user, so no test depends on another's rows.
import { PrismaClient } from '@prisma/client';
import { IdempotencyKeyInUseError } from '../../ports/errors';
import { IDEMPOTENCY_KEY_TTL_MS, StoredIdempotentResponse } from '../../ports/IIdempotencyKeyRepository';
import { IDEMPOTENCY_KEY_LOCK_NAMESPACE, PrismaIdempotencyKeyRepository } from './idempotency-key.repository';

const APP_ROLE_URL = process.env.LIFTING_TC_DATABASE_URL;
const OWNER_TC_URL = process.env.LIFTING_TC_OWNER_DATABASE_URL;
const describeOrSkip = APP_ROLE_URL && OWNER_TC_URL ? describe : describe.skip;
// Only read inside the guarded describe, where both are set.
const OWNER_URL = OWNER_TC_URL ?? '';
const APP_DB_URL = APP_ROLE_URL ?? '';
// See rls.db.e2e.spec.ts: a contended Windows run can pass Jest's 5s default hook timeout (#567).
const DB_E2E_HOOK_TIMEOUT_MS = 30_000;
const TEST_TIMEOUT_MS = 30_000;
const TX_TIMEOUT_MS = 15_000;
const QUEUE_WAIT_MS = 10_000;
const KEY = 'retry-key';

const RESPONSE: StoredIdempotentResponse = {
  fingerprint: 'abc',
  status: 201,
  body: { lift: 'Chin-up', action: 'add' },
};

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve: () => void = () => undefined;
  const promise = new Promise<void>((r) => {
    resolve = r;
  });
  return { promise, resolve: () => resolve() };
}

class Rollback extends Error {}

describeOrSkip('PrismaIdempotencyKeyRepository (e2e, lifting_app role)', () => {
  let owner: PrismaClient;
  let appDb: PrismaClient;
  let userCount = 0;
  let userId = '';

  /** Runs `body` with a repository on a transaction scoped to `user`, as a request does. */
  const asUser = <T>(body: (repo: PrismaIdempotencyKeyRepository) => Promise<T>, user = userId): Promise<T> =>
    appDb.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT set_config('app.current_user_id', ${user}, true)`;
        return body(new PrismaIdempotencyKeyRepository(tx as PrismaClient, user));
      },
      { maxWait: 10_000, timeout: TX_TIMEOUT_MS },
    );

  /** Polls until another transaction waits on this test's user's key lock, for up to `withinMs`. */
  async function lockQueued(withinMs: number): Promise<boolean> {
    const deadline = Date.now() + withinMs;
    const name = `${userId}:${KEY}`;
    while (Date.now() < deadline) {
      const [waiting] = await owner.$queryRaw<{ n: number }[]>`
        SELECT count(*)::int AS n FROM pg_locks
        WHERE locktype = 'advisory' AND NOT granted
          AND ((classid::bigint << 32) | objid::bigint) = hashtextextended(${name}, ${IDEMPOTENCY_KEY_LOCK_NAMESPACE})`;
      if ((waiting?.n ?? 0) > 0) return true;
      await new Promise((r) => setTimeout(r, 50));
    }
    return false;
  }

  /**
   * Holds the key in one transaction until released, saving the response first if `save`, and
   * rolling back if `rollback`. Resolves `entered` once the key is held.
   */
  function holdKey(opts: { save: boolean; rollback: boolean }) {
    const entered = deferred();
    const release = deferred();
    const done = asUser(async (repo) => {
      await repo.claim(KEY, 1_000);
      if (opts.save) await repo.save(KEY, RESPONSE);
      entered.resolve();
      await release.promise;
      if (opts.rollback) throw new Rollback();
    }).catch((err: unknown) => {
      if (!(err instanceof Rollback)) throw err;
    });
    return { entered: entered.promise, release: release.resolve, done };
  }

  beforeAll(async () => {
    owner = new PrismaClient({ datasources: { db: { url: OWNER_URL } } });
    appDb = new PrismaClient({ datasources: { db: { url: APP_DB_URL } } });
  }, DB_E2E_HOOK_TIMEOUT_MS);

  beforeEach(() => {
    userId = `idempotency-key-e2e-${process.pid}-${++userCount}`;
  });

  afterAll(async () => {
    await owner.idempotencyKey.deleteMany({ where: { userId: { startsWith: `idempotency-key-e2e-${process.pid}-` } } });
    await owner.$disconnect();
    await appDb.$disconnect();
  });

  it('stores a response a later request with the key reads back', async () => {
    await asUser(async (repo) => {
      expect(await repo.claim(KEY, 1_000)).toBeNull();
      await repo.save(KEY, RESPONSE);
    });
    expect(await asUser((repo) => repo.claim(KEY, 1_000))).toEqual(RESPONSE);
  });

  it('leaves no key for a write that rolls back', async () => {
    const held = holdKey({ save: true, rollback: true });
    await held.entered;
    held.release();
    await held.done;
    expect(await owner.idempotencyKey.count({ where: { userId } })).toBe(0);
    expect(await asUser((repo) => repo.claim(KEY, 1_000))).toBeNull();
  });

  it('makes a second request wait for the first, then read the response it committed', async () => {
    const held = holdKey({ save: true, rollback: false });
    await held.entered;
    const second = asUser((repo) => repo.claim(KEY, QUEUE_WAIT_MS));
    let queued = false;
    try {
      queued = await lockQueued(QUEUE_WAIT_MS);
    } finally {
      held.release();
    }
    await held.done;
    // Checked first, so a failure here names the missing wait.
    expect(queued).toBe(true);
    expect(await second).toEqual(RESPONSE);
  }, TEST_TIMEOUT_MS);

  it('makes a second request wait for the first, then run itself when the first rolled back', async () => {
    const held = holdKey({ save: true, rollback: true });
    await held.entered;
    const second = asUser((repo) => repo.claim(KEY, QUEUE_WAIT_MS));
    let queued = false;
    try {
      queued = await lockQueued(QUEUE_WAIT_MS);
    } finally {
      held.release();
    }
    await held.done;
    expect(queued).toBe(true);
    expect(await second).toBeNull();
  }, TEST_TIMEOUT_MS);

  it('answers a request that waits too long for the key as in use', async () => {
    const held = holdKey({ save: false, rollback: false });
    await held.entered;
    // A 200 ms wait stands in for the 10 s one.
    const late = asUser((repo) => repo.claim(KEY, 200));
    try {
      await expect(late).rejects.toBeInstanceOf(IdempotencyKeyInUseError);
    } finally {
      held.release();
    }
    await held.done;
  }, TEST_TIMEOUT_MS);

  it('puts lock_timeout back once the key is taken, so the rest of the request keeps its own', async () => {
    const timeouts = await appDb.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.current_user_id', ${userId}, true)`;
      await tx.$executeRaw`SELECT set_config('lock_timeout', '7s', true)`;
      await new PrismaIdempotencyKeyRepository(tx as PrismaClient, userId).claim(KEY, 1_000);
      return tx.$queryRaw<{ value: string }[]>`SELECT current_setting('lock_timeout') AS value`;
    });
    expect(timeouts).toEqual([{ value: '7s' }]);
  });

  it("keeps one user's keys from another", async () => {
    await asUser((repo) => repo.save(KEY, RESPONSE));
    const other = `${userId}-other`;
    expect(await asUser((repo) => repo.claim(KEY, 1_000), other)).toBeNull();
    // RLS refuses a row written for another user.
    await expect(
      appDb.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT set_config('app.current_user_id', ${other}, true)`;
        await tx.idempotencyKey.create({ data: { userId, key: 'stolen', fingerprint: 'x', status: 201 } });
      }),
    ).rejects.toThrow();
  });

  it('refuses to run outside a transaction, where the key would not commit with the write', async () => {
    await expect(new PrismaIdempotencyKeyRepository(appDb, userId).claim(KEY, 1_000)).rejects.toThrow(
      'An idempotency key needs the request transaction',
    );
  });

  describe('pruning keys older than 7 days (#1697)', () => {
    const DAY_MS = 24 * 60 * 60 * 1000;
    /** Stores a key as if it were written `ageMs` ago. */
    const storeAged = (key: string, ageMs: number) =>
      owner.idempotencyKey.create({
        data: { userId, key, fingerprint: RESPONSE.fingerprint, status: RESPONSE.status, body: RESPONSE.body as object, createdAt: new Date(Date.now() - ageMs) },
      });
    const keysOf = async (user: string) =>
      (await owner.idempotencyKey.findMany({ where: { userId: user }, orderBy: { key: 'asc' } })).map((r) => r.key);

    it('never replays an expired key, and lets the retry store it again', async () => {
      await storeAged(KEY, IDEMPOTENCY_KEY_TTL_MS + 60_000);
      await asUser(async (repo) => {
        expect(await repo.claim(KEY, 1_000)).toBeNull();
        await repo.save(KEY, { ...RESPONSE, fingerprint: 'new' });
      });
      expect(await asUser((repo) => repo.claim(KEY, 1_000))).toEqual({ ...RESPONSE, fingerprint: 'new' });
    });

    it("deletes the user's other expired keys on a keyed write, and keeps the rest", async () => {
      const other = `${userId}-other`;
      await storeAged('old', 8 * DAY_MS);
      await storeAged('recent', 6 * DAY_MS);
      await owner.idempotencyKey.create({
        data: { userId: other, key: 'old', fingerprint: 'x', status: 201, createdAt: new Date(Date.now() - 8 * DAY_MS) },
      });

      expect(await asUser((repo) => repo.claim(KEY, 1_000))).toBeNull();

      expect(await keysOf(userId)).toEqual(['recent']);
      // Another user's keys are outside this user's RLS policy, so they wait for that user's write.
      expect(await keysOf(other)).toEqual(['old']);
      expect(await asUser((repo) => repo.claim('recent', 1_000))).toEqual(RESPONSE);
    });

    it('keeps the expired keys when the write rolls back', async () => {
      await storeAged('old', 8 * DAY_MS);
      await asUser(async (repo) => {
        await repo.claim(KEY, 1_000);
        throw new Rollback();
      }).catch((err: unknown) => {
        if (!(err instanceof Rollback)) throw err;
      });
      expect(await keysOf(userId)).toEqual(['old']);
    });
  });

  it('stores a handler that returns nothing as a null body', async () => {
    await asUser((repo) => repo.save(KEY, { fingerprint: 'abc', status: 204, body: undefined }));
    expect(await asUser((repo) => repo.claim(KEY, 1_000))).toEqual({ fingerprint: 'abc', status: 204, body: undefined });
  });
});
