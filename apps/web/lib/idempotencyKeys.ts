/**
 * Idempotency keys for writes a lifter may retry (#1662): one per request, kept while its save is
 * failing so that sending the same request again sends the same key, and the API answers with the
 * first response if that save in fact reached it.
 *
 * - A key is held per whole request (what the caller passes: its target and body), so a different
 *   request never reuses one and gets a 422. A caller names a macrocycle by its id where it has
 *   one, as the API's fingerprint does, so a retry after the macrocycle is renumbered still matches.
 * - It's kept in sessionStorage, so it survives the picker closing or the page reloading: the
 *   lifter retrying from a reopened picker still sends it.
 * - It's dropped once the save succeeds or the API refuses the key (422), and ignored after
 *   {@link KEY_TTL_MS}. The same request made on purpose later gets a new key and is stored again.
 *   Within that window a repeat of a failed save counts as its retry.
 */

/** How long a failed save's key is reused for its retry. */
export const KEY_TTL_MS = 10 * 60 * 1000;

const PREFIX = 'idempotency-key:';

/** Where keys are kept when sessionStorage can't be used (a private window that refuses it). */
const fallback = new Map<string, string>();

function storage(): Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'> {
  try {
    const s = window.sessionStorage;
    s.getItem(PREFIX);
    return s;
  } catch {
    return {
      getItem: (k) => fallback.get(k) ?? null,
      setItem: (k, v) => void fallback.set(k, v),
      removeItem: (k) => void fallback.delete(k),
      key: (i) => [...fallback.keys()][i] ?? null,
      length: fallback.size,
    };
  }
}

/** A random UUID, also where `crypto.randomUUID` is missing (plain HTTP, Safari before 15.4). */
export function newKey(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = ((b[6] ?? 0) & 0x0f) | 0x40;
  b[8] = ((b[8] ?? 0) & 0x3f) | 0x80;
  const hex = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** The key for `request`: the one a failed save of it left, or a new one. */
export function idempotencyKeyFor(request: unknown, now = Date.now()): string {
  const name = PREFIX + JSON.stringify(request);
  const s = storage();
  try {
    const held = JSON.parse(s.getItem(name) ?? 'null') as { key?: unknown; at?: unknown } | null;
    if (held && typeof held.key === 'string' && typeof held.at === 'number' && now - held.at < KEY_TTL_MS) {
      return held.key;
    }
  } catch {
    // A value that isn't ours; replaced below.
  }
  const key = newKey();
  s.setItem(name, JSON.stringify({ key, at: now }));
  return key;
}

/** Drops `request`'s key, once its save succeeded or the API refused the key. */
export function forgetIdempotencyKey(request: unknown): void {
  storage().removeItem(PREFIX + JSON.stringify(request));
}

/** Drops the key of every request that is an array whose first part is `first`. */
export function forgetIdempotencyKeysOf(first: string): void {
  const s = storage();
  const start = `${PREFIX}[${JSON.stringify(first)},`;
  const names = Array.from({ length: s.length }, (_, i) => s.key(i));
  for (const name of names) if (name?.startsWith(start)) s.removeItem(name);
}

/**
 * Sends `request` with its key, dropping the key once the save succeeds or the API refuses the
 * key as reused (422). Any other failure keeps it for the retry, and is rethrown.
 */
export async function sendWithIdempotencyKey<T>(request: unknown, send: (key: string) => Promise<T>): Promise<T> {
  const key = idempotencyKeyFor(request);
  try {
    const result = await send(key);
    forgetIdempotencyKey(request);
    return result;
  } catch (err) {
    if ((err as { status?: unknown } | null)?.status === 422) forgetIdempotencyKey(request);
    throw err;
  }
}
