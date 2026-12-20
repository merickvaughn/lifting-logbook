import { test as base, type BrowserContext, type Request } from '@playwright/test';

// Every spec imports `test` and `expect` from here, not from '@playwright/test', so a failing
// test also says which of the app's own scripts or stylesheets its pages lost (#2422), and which
// of their requests to the mock API got no answer (#2473).
// fixtures.test.ts checks the imports.
export * from '@playwright/test';

const ASSET_TYPES = ['script', 'stylesheet'];

// A cancelled request isn't a lost one: ERR_ABORTED is what navigating away gives, and
// route.abort() in a test gives ERR_FAILED (its default), ERR_ABORTED or ERR_BLOCKED_BY_CLIENT.
const CANCELLED = ['net::ERR_ABORTED', 'net::ERR_FAILED', 'net::ERR_BLOCKED_BY_CLIENT'];

/**
 * Records what a page in `context` loses: each script or stylesheet from `appURL`'s origin that
 * fails to load, and each request to `apiURL`'s origin that gets no answer.
 */
export function recordLostRequests(context: BrowserContext, appURL: string, apiURL?: string): string[] {
  const { origin } = new URL(appURL);
  const apiOrigin = apiURL && new URL(apiURL).origin;
  const lost: string[] = [];
  const recordAsset = (request: Request, reason: string) => {
    if (!ASSET_TYPES.includes(request.resourceType())) return;
    if (new URL(request.url()).origin !== origin) return;
    const page = request.headers()['referer'] ?? 'unknown page';
    lost.push(`${request.resourceType()} ${request.url()}: ${reason} (requested by ${page})`);
  };
  context.on('requestfailed', (request) => {
    const reason = request.failure()?.errorText ?? 'unknown error';
    // Chromium can add a suffix: a blocked request is 'net::ERR_BLOCKED_BY_CLIENT.Inspector'.
    if (CANCELLED.some((code) => reason.startsWith(code))) return;
    if (new URL(request.url()).origin === apiOrigin) lost.push(`${request.method()} ${request.url()}: ${reason}`);
    else recordAsset(request, reason);
  });
  // Assets only: the mock API answers 4xx and 5xx on purpose.
  context.on('response', (response) => {
    if (response.status() >= 400) recordAsset(response.request(), `HTTP ${response.status()}`);
  });
  return lost;
}

export const test = base.extend({
  context: async ({ context, baseURL }, use, testInfo) => {
    const lost = baseURL ? recordLostRequests(context, baseURL, process.env.PLAYWRIGHT_MOCK_API_URL) : [];
    await use(context);
    // Only a test that has already failed reports them, so this never fails a passing test.
    if (lost.length > 0 && testInfo.status !== testInfo.expectedStatus) {
      throw new Error(
        `The page lost ${lost.length} of its requests, so this test's failure may not be an app bug. ` +
          `See docs/runbooks/playwright-e2e.md, "a page loses one of its requests":\n` +
          lost.map((line) => `  - ${line}`).join('\n'),
      );
    }
  },
});
