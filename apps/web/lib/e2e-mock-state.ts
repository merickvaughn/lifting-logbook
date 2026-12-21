/**
 * Which Playwright worker's mock API a request belongs to (#2657). The browser tests run one mock
 * per worker behind e2e/mock-router.mjs; e2e/fixtures.ts puts this header on every request a test
 * makes, and the web server passes it on to the API (lib/api.ts, local dev auth only), so the
 * router can send each request to its worker's mock.
 */
export const E2E_MOCK_STATE_HEADER = 'x-e2e-mock-state';

/** The header to send to the API for a request that came in with `incoming`'s headers. */
export function e2eMockStateHeaders(incoming: Pick<Headers, 'get'>): Record<string, string> {
  const value = incoming.get(E2E_MOCK_STATE_HEADER);
  return value ? { [E2E_MOCK_STATE_HEADER]: value } : {};
}
