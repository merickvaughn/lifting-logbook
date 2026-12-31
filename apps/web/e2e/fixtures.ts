import { test as base, expect, type BrowserContext, type Locator, type Page, type Request } from '@playwright/test';
import { e2eTestRequestHeaders } from '../lib/e2e-mock-state';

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

/**
 * Clicks `button` until `landed` shows. A page is server-rendered, so a click that arrives before
 * React hydrates it finds no handler and is lost, and a loaded machine or a cold `next dev` compile
 * makes that window wide enough to hit (#2641, #2656). Use it for the first click after a page
 * load or reload; once one click has landed, the page has hydrated.
 *
 * Only for a click that is idempotent once it lands: a slow round trip can make it click again
 * after the first click took effect. It doesn't click once `landed` shows, so `landed` must be
 * hidden before the click.
 *
 * It clicks only while `button` is visible, with a short timeout of its own: a retry that finds
 * the button disabled by the first click's save would otherwise wait for it, and once the save
 * lands the button can be gone, so that wait outlasted the whole retry (#1049).
 */
export async function clickOnceHydrated(button: Locator, landed: Locator) {
  await expect(async () => {
    if (!(await landed.isVisible()) && (await button.isVisible())) await button.click({ timeout: 1_000 });
    await expect(landed).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 20_000 });
}

/**
 * Waits until the logger has moved off `lift`, as it does once the lift's last set is logged
 * (#3393): to the next lift with a set to log, or to the overview after the last.
 */
export async function expectMovedOn(page: Page, lift: string) {
  const shown = page.getByRole('button', { name: `Go to ${lift}`, exact: true }).and(page.locator('[aria-current="true"]'));
  await expect(shown).toHaveCount(0);
}

/**
 * Waits until React has hydrated `element`, by the props React attaches to each DOM node it owns.
 * For the first action on a page that may have loaded in full, where `clickOnceHydrated` can't be
 * used: a click that mustn't repeat, such as a save that re-enables its button before the page it
 * opens has loaded, or a field typed into before hydration, which hydration resets (#3042).
 */
export async function expectHydrated(element: Locator) {
  await expect
    .poll(() => element.evaluate((el) => Object.keys(el).some((key) => key.startsWith('__reactProps'))), {
      timeout: 20_000,
    })
    .toBe(true);
}

/**
 * Opens the timer sheet over a workout's logger on its Timer tab (#3067): the sheet replaced the
 * timer page, and the `?timer=settings` ask is how a link opens it.
 */
export async function openTimerSheet(page: Page, path = '/macrocycle/1/workout/1', options?: { timeout?: number }) {
  await page.goto(`${path}?timer=settings`, options);
  const sheet = page.getByRole('dialog', { name: 'Workout timer' });
  await expect(sheet.getByRole('tab', { name: 'Settings' })).toHaveAttribute('aria-selected', 'true');
  await sheet.getByRole('tab', { name: 'Timer' }).click();
  return sheet;
}

export const test = base.extend({
  // Each worker has a mock API of its own (#2657): this header, on every request the page and the
  // test's `request` make, tells e2e/mock-router.mjs which one, and lib/api.ts passes it on from
  // the web server. parallelIndex runs 0 to workers - 1, so a restarted worker reuses its mock.
  // The staging run talks to the real API, which doesn't allow the header, so it gets none.
  extraHTTPHeaders: async ({ extraHTTPHeaders }, use, testInfo) => {
    await use({
      ...extraHTTPHeaders,
      ...e2eTestRequestHeaders(testInfo.parallelIndex, process.env.PLAYWRIGHT_MOCK_API_URL),
    });
  },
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
