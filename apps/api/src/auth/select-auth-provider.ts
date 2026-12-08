import { ClerkAuthProvider } from '../adapters/clerk/clerk-auth.adapter';
import { DevAuthProvider } from '../adapters/dev/dev-auth.adapter';

// Reads CLERK_SECRET_KEY, AUTH_PROVIDER and NODE_ENV. A record rather than an interface
// naming them, since NodeJS.ProcessEnv has only an index signature for these keys.
type AuthEnv = Record<string, string | undefined>;

/**
 * Picks the API's auth provider from the environment, or throws so the API refuses to start.
 *
 * - `CLERK_SECRET_KEY` set: Clerk.
 * - `CLERK_SECRET_KEY` set but empty: refused (a Helm or container misconfiguration), except under
 *   `NODE_ENV=test`, where `jest.env.setup.js` sets it to '' on purpose.
 * - `CLERK_SECRET_KEY` unset: `DevAuthProvider`, which treats any bearer token as a user id. It needs
 *   the explicit opt-in `AUTH_PROVIDER=dev`, and is refused under `NODE_ENV=production` even with
 *   it, so a deploy that lost its Clerk secret fails to start instead of running unauthenticated
 *   (#1620).
 */
export function selectAuthProvider(env: AuthEnv): typeof ClerkAuthProvider | typeof DevAuthProvider {
  const secret = env.CLERK_SECRET_KEY;
  if (secret === '' && env.NODE_ENV !== 'test') {
    throw new Error(
      'CLERK_SECRET_KEY is set but empty — refusing to fall back to DevAuthProvider. ' +
        'Set a real Clerk secret key, or unset it and set AUTH_PROVIDER=dev for local development.',
    );
  }
  if (secret) return ClerkAuthProvider;

  if (env.NODE_ENV === 'production') {
    throw new Error(
      'CLERK_SECRET_KEY is not set and NODE_ENV is production — refusing to start with ' +
        'DevAuthProvider, which accepts any bearer token as a user id.',
    );
  }
  if (env.AUTH_PROVIDER !== 'dev') {
    throw new Error(
      'CLERK_SECRET_KEY is not set and AUTH_PROVIDER is not "dev" — refusing to start with ' +
        'DevAuthProvider, which accepts any bearer token as a user id. For local development, ' +
        'set AUTH_PROVIDER=dev; otherwise set CLERK_SECRET_KEY.',
    );
  }
  return DevAuthProvider;
}
