/**
 * How long a key is kept (#1697, ADR-051 Amendment 2). An older key is deleted the next time the
 * user sends a key, and never replayed.
 */
export const IDEMPOTENCY_KEY_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/** The response stored for a write sent with an idempotency key (#1662). */
export interface StoredIdempotentResponse {
  /** SHA-256 of the request's method, path and body, so the same key with another request is refused. */
  fingerprint: string;
  status: number;
  body: unknown;
}

/**
 * The user's idempotency keys (#1662, ADR-051 decision 3). Both calls run in the request's
 * transaction, so a write that rolls back leaves no key.
 */
export interface IIdempotencyKeyRepository {
  /**
   * Takes the key for the rest of the request's transaction, waiting for another request that
   * holds it to finish, then deletes the user's keys older than {@link IDEMPOTENCY_KEY_TTL_MS} and
   * returns the response stored for it, or null when none is. Throws
   * {@link IdempotencyKeyInUseError} when the wait outlasts `waitMs`.
   */
  claim(key: string, waitMs: number): Promise<StoredIdempotentResponse | null>;

  /** Stores the response for a key this request claimed. */
  save(key: string, response: StoredIdempotentResponse): Promise<void>;
}
