import type { ReactNode } from 'react';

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
}

export const ClerkProvider = ({ children }: { children: ReactNode }) => <>{children}</>;

export const useAuth = () => ({
  isLoaded: clerk.isLoaded,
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

