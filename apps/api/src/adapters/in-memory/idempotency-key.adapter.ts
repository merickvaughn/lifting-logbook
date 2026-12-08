import {
  IDEMPOTENCY_KEY_TTL_MS,
  IIdempotencyKeyRepository,
  StoredIdempotentResponse,
} from '../../ports/IIdempotencyKeyRepository';

/**
 * The user's idempotency keys for the in-memory API (#1662). It has no transactions, so a key is
 * saved once the write has succeeded and nothing waits on a request still running. Keys older than
 * {@link IDEMPOTENCY_KEY_TTL_MS} are dropped on claim, as the Postgres store does (#1697).
 */
export class InMemoryIdempotencyKeyRepository implements IIdempotencyKeyRepository {
  private readonly keys = new Map<string, { response: StoredIdempotentResponse; createdAt: number }>();

  async claim(key: string): Promise<StoredIdempotentResponse | null> {
    const cutoff = Date.now() - IDEMPOTENCY_KEY_TTL_MS;
    for (const [k, { createdAt }] of this.keys) {
      if (createdAt < cutoff) this.keys.delete(k);
    }
    return this.keys.get(key)?.response ?? null;
  }

  async save(key: string, response: StoredIdempotentResponse): Promise<void> {
    this.keys.set(key, { response, createdAt: Date.now() });
  }
}
