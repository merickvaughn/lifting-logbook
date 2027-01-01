import { useSyncExternalStore, type ReactNode } from 'react';

/**
 * A stand-in for @clerk/expo. Jest applies a node-module mock in the root `__mocks__` folder to
 * every mobile test, with no `jest.mock` call: Clerk's real provider talks to Clerk's servers and
 * native modules. Tests steer it through `clerk`, and
 * `resetClerk()` returns it to a signed-in user with a token.
 */
export const clerk = {
  isLoaded: true,
  isSignedIn: true,
  token: 'test-session-token' as string | null,
  email: 'lifter+clerk_test@example.com',
  signOut: jest.fn(async () => {}),
};

export function resetClerk() {
  clerk.isLoaded = true;
  clerk.isSignedIn = true;
  clerk.token = 'test-session-token';
  jest.clearAllMocks();
  // `clearAllMocks` keeps an implementation a test set, such as a reload that always fails.
  clerkInstance.__internal_reloadInitialResources.mockReset().mockImplementation(async () => {});
}

/** The Clerk instance the provider loads; `(authed)/_layout.tsx` asks it to load again on Retry (#3133). */
export const clerkInstance = {
  __internal_reloadInitialResources: jest.fn(async () => {}),
};

export const getClerkInstance = () => clerkInstance;

export const ClerkProvider = ({ children }: { children: ReactNode }) => <>{children}</>;

const loadListeners = new Set<() => void>();

/** Clerk finishes loading while a screen is up, as its reload does once the connection is back. */
export function finishLoading() {
  clerk.isLoaded = true;
  loadListeners.forEach((listener) => listener());
}

const subscribeToLoad = (listener: () => void) => {
  loadListeners.add(listener);
  return () => loadListeners.delete(listener);
};

export const useAuth = () => ({
  isLoaded: useSyncExternalStore(subscribeToLoad, () => clerk.isLoaded),
  isSignedIn: clerk.isSignedIn,
  userId: clerk.isSignedIn ? 'user_test' : null,
  getToken: getToken,
  signOut: clerk.signOut,
});

// One function for every render, as Clerk's is, so `useApiClient` doesn't rebuild the client.
const getToken = async () => clerk.token;

export const useUser = () => ({
  isLoaded: true,
  user: clerk.isSignedIn ? { primaryEmailAddress: { emailAddress: clerk.email } } : null,
});

