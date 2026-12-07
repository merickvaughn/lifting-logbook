import { Prisma } from '@prisma/client';
import { SpanStatusCode, trace } from '@opentelemetry/api';
import {
  IDEMPOTENCY_KEY_TTL_MS,
  IIdempotencyKeyRepository,
  StoredIdempotentResponse,
} from '../../ports/IIdempotencyKeyRepository';
import { IdempotencyKeyInUseError } from '../../ports/errors';
import { PrismaExecutor, canStartTransaction } from './prisma-tx.util';

/** Seeds the key lock's hash, so it's a different lock from the user's other advisory locks. */
export const IDEMPOTENCY_KEY_LOCK_NAMESPACE = 1662;

/** Postgres's `lock_not_available`, raised when a lock wait reaches `lock_timeout`. */
const LOCK_NOT_AVAILABLE = '55P03';

/**
 * Prisma reports a failed raw query as P2010 and puts Postgres's code in `meta.code`; the message
 * check is the same fallback the macrocycle and supplement locks use, for an error that carries the
 * code only in its text.
 */
function isLockNotAvailable(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  const meta = (err as { meta?: { code?: unknown } }).meta;
  return meta?.code === LOCK_NOT_AVAILABLE || err.message.includes(LOCK_NOT_AVAILABLE);
}

const tracer = trace.getTracer('prisma-idempotency-key-repository');

export class PrismaIdempotencyKeyRepository implements IIdempotencyKeyRepository {
  constructor(
    private readonly prisma: PrismaExecutor,
    private readonly userId: string,
  ) {}

  /**
   * A transaction-scoped advisory lock on the user's key, so a second request with the key waits
   * until the first one's transaction ends, then reads what it committed. Raw SQL emits no span of
   * its own (ADR-024), hence the manual one.
   *
   * It refuses to run on the base client: outside a transaction the lock would last one statement
   * and the saved key wouldn't commit with the write, so the key would look honoured and not be.
   */
  async claim(key: string, waitMs: number): Promise<StoredIdempotentResponse | null> {
    if (canStartTransaction(this.prisma)) {
      throw new Error('An idempotency key needs the request transaction');
    }
    await tracer.startActiveSpan('idempotency_key.lock', async (span) => {
      try {
        span.setAttribute('lock.wait_ms', waitMs);
        // One round trip reads the request's lock_timeout and sets the wait. The materialized CTE
        // is read before the outer select runs set_config, so `previous` is the value before it.
        const settings = await this.prisma.$queryRaw<{ previous: string }[]>`
          WITH prev AS MATERIALIZED (SELECT current_setting('lock_timeout') AS previous)
          SELECT previous, set_config('lock_timeout', ${`${waitMs}ms`}, true) AS applied FROM prev`;
        try {
          // void doesn't deserialize, hence the cast to text.
          await this.prisma.$queryRaw`
            SELECT pg_advisory_xact_lock(hashtextextended(${this.userId} || ':' || ${key}, ${IDEMPOTENCY_KEY_LOCK_NAMESPACE}))::text`;
        } catch (err) {
          // The failed statement aborts the transaction, which the 409 rolls back.
          if (!isLockNotAvailable(err)) throw err;
          span.setAttribute('lock.acquired', false);
          throw new IdempotencyKeyInUseError();
        }
        const previous = settings[0]?.previous;
        // current_setting always returns a row; restoring a guess could turn the timeout off.
        if (previous === undefined) throw new Error('current_setting(lock_timeout) returned no row');
        await this.prisma.$queryRaw`SELECT set_config('lock_timeout', ${previous}, true)`;
        span.setAttribute('lock.acquired', true);
      } catch (err) {
        if (!(err instanceof IdempotencyKeyInUseError)) {
          span.setStatus({ code: SpanStatusCode.ERROR, message: err instanceof Error ? err.message : String(err) });
        }
        throw err;
      } finally {
        span.end();
      }
    });
    // Pruning on write (#1697): the user's expired keys go in this transaction, so an expired key
    // is never replayed and its row is gone before save() stores the key again. A concurrent keyed
    // request deleting the same rows scans them in the same order, so it waits rather than deadlocks.
    await this.prisma.idempotencyKey.deleteMany({
      where: { userId: this.userId, createdAt: { lt: new Date(Date.now() - IDEMPOTENCY_KEY_TTL_MS) } },
    });
    const row = await this.prisma.idempotencyKey.findUnique({
      where: { userId_key: { userId: this.userId, key } },
    });
    return row ? { fingerprint: row.fingerprint, status: row.status, body: row.body ?? undefined } : null;
  }

  async save(key: string, response: StoredIdempotentResponse): Promise<void> {
    await this.prisma.idempotencyKey.create({
      data: {
        userId: this.userId,
        key,
        fingerprint: response.fingerprint,
        status: response.status,
        // The API's clock, which claim()'s cutoff uses, rather than the database's default.
        createdAt: new Date(),
        // A handler that returns nothing (a 204) stores SQL NULL.
        body: response.body === undefined ? Prisma.DbNull : (response.body as Prisma.InputJsonValue),
      },
    });
  }
}
