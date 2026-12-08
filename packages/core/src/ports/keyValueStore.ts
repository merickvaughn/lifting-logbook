/**
 * Async key-value storage for non-secret local state: timer settings, the in-flight
 * timer run, an unsubmitted workout draft (ADR-050 decision 3).
 *
 * Web implements it over the browser's synchronous web storage, resolving at once;
 * mobile implements it over AsyncStorage. It is async because the native stores are.
 * Secrets never go through it: the mobile session token lives in `expo-secure-store`.
 *
 * Implementations may reject (a full or disabled store). Callers decide what a
 * failure means; the timer's storage fails open (ADR-035). Every call must settle,
 * resolving or rejecting: the timer's storage runs its calls in order, so one that
 * never settles holds up every save after it. An implementation over a native store
 * that can stall bounds its calls with a timeout and rejects.
 */
export interface KeyValueStore {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
}
