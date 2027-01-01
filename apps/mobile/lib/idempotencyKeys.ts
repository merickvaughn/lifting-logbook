import { randomUUID } from 'expo-crypto';

/**
 * Idempotency keys for writes a lifter may retry (#1662), as web's `lib/idempotencyKeys.ts` keeps
 * them: one per whole request, kept while its save is failing, so the same request sent again
 * sends the same key and the API answers with the first response if that save in fact reached it.
 *
 * They're kept for the app's life rather than a screen's, so a retry from a picker opened again
 * still sends the key (#3168). They're dropped once the save succeeds or the API refuses the key
 * (422), and ignored after {@link KEY_TTL_MS}, as on the web. A closed app forgets them, as a closed
 * browser tab forgets web's.
 */

/**
 * The first element of every focus block create's request (Focus work, the Calendar, Settings →
 * Phases and the next-macrocycle wizard), so a delete drops every failed create's key (#3377).
 */
export const FOCUS_BLOCK_CREATE = 'focus-block-create';

/** How long a failed save's key is reused for its retry: web's `KEY_TTL_MS`. */
export const KEY_TTL_MS = 10 * 60 * 1000;

const held = new Map<string, { key: string; at: number }>();

/** The key for `request`: the one a failed save of it left, or a new one. */
export function idempotencyKeyFor(request: unknown, now = Date.now()): string {
  const name = JSON.stringify(request);
  const kept = held.get(name);
  if (kept !== undefined && now - kept.at < KEY_TTL_MS) return kept.key;
  const key = randomUUID();
  held.set(name, { key, at: now });
  return key;
}

/** Drops `request`'s key, once its save succeeded or the API refused the key. */
export function forgetIdempotencyKey(request: unknown): void {
  held.delete(JSON.stringify(request));
}

/**
 * Drops the keys of every request whose first element is `first`, as web's does: deleting a focus
 * block drops failed creates' keys, since one may have stored the block just deleted (#3377).
 */
export function forgetIdempotencyKeysOf(first: string): void {
  const start = `[${JSON.stringify(first)},`;
  for (const name of [...held.keys()]) if (name.startsWith(start)) held.delete(name);
}
