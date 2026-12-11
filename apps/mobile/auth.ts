/**
 * The app's auth-header strategy for `@lifting-logbook/api-client` (ADR-050 decision 2). The app
 * calls the API directly, like the web app's browser code, so the Clerk session token goes in
 * plain `Authorization`; there is no Cloud Run identity-token hop.
 *
 * The token is never logged: this module and api.ts write nothing to the console, and
 * auth.test.tsx fails if a log call carries a token.
 */
export type GetToken = () => Promise<string | null>;

/** Builds `getAuthHeaders`: a bearer header while Clerk has a session token, `{}` without one. */
export function makeGetAuthHeaders(getToken: GetToken): () => Promise<Record<string, string>> {
  return async (): Promise<Record<string, string>> => {
    const token = await getToken();
    return token ? { Authorization: `Bearer ${token}` } : {};
  };
}
