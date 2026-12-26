import { test, expect, clickOnceHydrated, type Page } from './fixtures';

// Mock API base. Host pinned to 127.0.0.1 (not localhost): IPv4-only dev servers + Windows
// localhost -> ::1 (#741). The PORT is injected per-run by playwright.config.ts (#746).
const MOCK_API = process.env.PLAYWRIGHT_MOCK_API_URL ?? 'http://127.0.0.1:3004';

// spec: requirement-275
// A reload opens the logger on the lift that was shown, and a first visit on the first lift (#3013).

test.beforeEach(async ({ request }) => {
  await request.get(`${MOCK_API}/__reset`);
});

const heading = (page: Page) => page.locator('[data-position-heading]');

// A remount replaces the logger's elements and scrolls the page to the top. Tag the heading's
// element, then check the same element is still there and the page isn't back at the top. The page's
// scroll position itself can move: logging the first set removes the missed-workout line above the
// logger (#2940), and the browser's scroll anchoring then keeps the sets where they were on screen.
async function tagLogger(page: Page): Promise<void> {
  await heading(page).evaluate((el) => el.setAttribute('data-e2e-kept', ''));
  expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
}
async function expectNotRemounted(page: Page): Promise<void> {
  await expect(page.locator('[data-position-heading][data-e2e-kept]')).toHaveCount(1);
  expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
}

/** Opens workout 1, moves to its second lift once the page is hydrated, and returns that lift's name. */
async function toSecondLift(page: Page): Promise<string> {
  await page.goto('/macrocycle/1/workout/1');
  const next = page.getByRole('button', { name: /^Next: / });
  const second = (await next.getAttribute('aria-label'))?.replace(/^Next: /, '') ?? '';
  expect(second).not.toBe('');
  await clickOnceHydrated(next, heading(page).filter({ hasText: second }));
  return second;
}

test('a reload opens the logger on the lift shown before it (#3013)', async ({ page }) => {
  await page.goto('/macrocycle/1/workout/1');
  const first = (await heading(page).textContent())?.trim();
  const second = await toSecondLift(page);
  expect(second).not.toBe(first);
  expect(new URL(page.url()).pathname).toBe('/macrocycle/1/workout/1');

  await page.reload();
  await expect(heading(page)).toHaveText(second);
});

// The issue's own case: log a set, then reload to check it saved. A logged set refreshes the
// page's server data, which must not put the address back without the lift, nor remount the
// logger (a remount scrolled the page to the top).
test('a reload after logging a set opens on that set’s lift (#3013)', async ({ page }) => {
  const second = await toSecondLift(page);
  const log = page.getByRole('button', { name: 'Log set 1' }).first();
  await log.scrollIntoViewIfNeeded();
  await tagLogger(page);
  const saved = page.waitForResponse((r) => r.request().method() === 'POST' && r.url().includes('lift-records'));
  await log.click();
  await saved;
  await page.waitForLoadState('networkidle');
  await expect(page).toHaveURL(/[?&]lift=/);
  await expectNotRemounted(page);

  await page.reload();
  await expect(heading(page)).toHaveText(second);
});

test('Back from another page opens the logger on the lift shown before leaving (#3013)', async ({ page }) => {
  const second = await toSecondLift(page);

  await page.getByRole('link', { name: /Workout details/ }).click();
  await expect(page).not.toHaveURL(/\/workout\/1(\?|$)/);
  await page.goBack();
  await expect(heading(page)).toHaveText(second);
});

// Back restores Next's router with the whole address, `?lift=` included; a set logged then must
// not remount the logger either. Coming back asks the server for nothing, so it works offline.
test('a set logged after Back keeps the page where it was, and the lift in the address (#3013)', async ({ page }) => {
  const second = await toSecondLift(page);
  await page.getByRole('link', { name: /Workout details/ }).click();
  await expect(page).not.toHaveURL(/\/workout\/1(\?|$)/);
  await page.waitForLoadState('networkidle');
  const pageRequests: string[] = [];
  page.on('request', (r) => {
    if (new URL(r.url()).pathname === '/macrocycle/1/workout/1') pageRequests.push(r.url());
  });
  await page.goBack();
  await expect(page).toHaveURL(/[?&]lift=/);
  await expect(heading(page)).toHaveText(second);

  const log = page.getByRole('button', { name: 'Log set 1' }).first();
  await log.scrollIntoViewIfNeeded();
  await tagLogger(page);
  // Settled: nothing was fetched for the page, nothing remounted it, and the lift stayed in the address.
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(500);
  expect(pageRequests).toEqual([]);
  await expectNotRemounted(page);
  await expect(page).toHaveURL(/[?&]lift=/);
  const saved = page.waitForResponse((r) => r.request().method() === 'POST' && r.url().includes('lift-records'));
  await log.click();
  await saved;
  await page.waitForLoadState('networkidle');
  await expect(page).toHaveURL(/[?&]lift=/);
  await expectNotRemounted(page);
});

test('a first visit opens the logger on the workout’s first lift (#3013)', async ({ page }) => {
  await page.goto('/macrocycle/1/workout/1');
  const first = (await heading(page).textContent())?.trim();
  await toSecondLift(page);

  // Coming back by a link to the workout, not a reload, starts at the first lift.
  await page.goto('/macrocycle/1/workout/1');
  await expect(heading(page)).toHaveText(first ?? '');
});
