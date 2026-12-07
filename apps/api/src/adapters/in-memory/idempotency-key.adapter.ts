import { IIdempotencyKeyRepository, StoredIdempotentResponse } from '../../ports/IIdempotencyKeyRepository';

/**
 * The user's idempotency keys for the in-memory API (#1662). It has no transactions, so a key is
 * saved once the write has succeeded and nothing waits on a request still running.
 */
export class InMemoryIdempotencyKeyRepository implements IIdempotencyKeyRepository {
  private readonly keys = new Map<string, StoredIdempotentResponse>();

  async claim(key: string): Promise<StoredIdempotentResponse | null> {
    return this.keys.get(key) ?? null;
  }

  async save(key: string, response: StoredIdempotentResponse): Promise<void> {
    this.keys.set(key, response);
  }
}
