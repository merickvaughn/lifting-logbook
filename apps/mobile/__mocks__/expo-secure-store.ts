/**
 * A stand-in for expo-secure-store, whose real module needs the Android Keystore: an in-memory
 * store, reset by `resetSecureStore()`. Only the calls the app makes itself are here; Clerk's
 * token cache has its own stand-in (`__mocks__/@clerk/expo/token-cache.ts`).
 */
const store = new Map<string, string>();

export const getItem = jest.fn((key: string): string | null => store.get(key) ?? null);
export const setItem = jest.fn((key: string, value: string): void => {
  store.set(key, value);
});

export function resetSecureStore() {
  store.clear();
  getItem.mockClear();
  setItem.mockClear();
}
