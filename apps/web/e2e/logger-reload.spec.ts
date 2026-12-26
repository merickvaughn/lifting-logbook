import { test, expect, clickOnceHydrated, type Locator, type Page } from './fixtures';

// Mock API base. Host pinned to 127.0.0.1 (not localhost): IPv4-only dev servers + Windows
// localhost -> ::1 (#741). The PORT is injected per-run by playwright.config.ts (#746).
const MOCK_API = process.env.PLAYWRIGHT_MOCK_API_URL ?? 'http://127.0.0.1:3004';

// spec: requirement-275
// A reload opens the logger on the lift that was shown, and a first visit on the first lift (#3013).

test.beforeEach(async ({ request }) => {
  await request.get(`${MOCK_API}/__reset`);
});

const heading = (page: Page) => page.locator('[data-position-heading]');

// The flaw sent the page back to the top after a set was logged, so the set just logged was off
// screen. Check that set is still in view, not the exact scroll position: logging the first set
// removes the missed-workout line above the logger (#2940), and the browser's scroll anchoring then
// lowers the scroll position by that line's height to keep the sets where they were on screen.
async function logSetAndCheckItStaysInView(page: Page, log: Locator): Promise<void> {
  const saved = page.waitForResponse((r) => r.request().method() === 'POST' && r.url().includes('lift-records'));
  // A logged set refreshes the page's server data; the jump came when that data rendered.
  const refreshed = page.waitForResponse((r) => {
    const url = new URL(r.url());
    return url.pathname === '/macrocycle/1/workout/1' && url.searchParams.has('_rsc');
  });
  // Keep the lowest scroll position seen from here on, so a jump to the top counts even if moving
  // focus to the logged set scrolls the page back down straight after.
  await page.evaluate(() => {
    const w = window as Window & { lowestScrollY?: number };
    w.lowestScrollY = window.scrollY;
    const note = () => {
      w.lowestScrollY = Math.min(w.lowestScrollY ?? window.scrollY, window.scrollY);
    };
    window.addEventListener('scroll', note);
    const everyFrame = () => {
      note();
      requestAnimationFrame(everyFrame);
    };
    requestAnimationFrame(everyFrame);
  });
  await log.click();
  await saved;
  await (await refreshed).finished();
  await page.waitForTimeout(500);
  await expect(page).toHaveURL(/[?&]lift=/);
  await expect(page.getByRole('button', { name: 'Edit set 1' }).first()).toBeInViewport();
  expect(await page.evaluate(() => (window as Window & { lowestScrollY?: number }).lowestScrollY)).toBeGreaterThan(0);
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
  expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
  await logSetAndCheckItStaysInView(page, log);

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
  const scrolled = await page.evaluate(() => window.scrollY);
  expect(scrolled).toBeGreaterThan(0);
  // Settled: nothing was fetched for the page, nothing moved it, and the lift stayed in the address.
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(500);
  expect(pageRequests).toEqual([]);
  expect(await page.evaluate(() => window.scrollY)).toBe(scrolled);
  await expect(page).toHaveURL(/[?&]lift=/);
  await logSetAndCheckItStaysInView(page, log);
});

test('a first visit opens the logger on the workout’s first lift (#3013)', async ({ page }) => {
  await page.goto('/macrocycle/1/workout/1');
  const first = (await heading(page).textContent())?.trim();
  await toSecondLift(page);

  // Coming back by a link to the workout, not a reload, starts at the first lift.
  await page.goto('/macrocycle/1/workout/1');
  await expect(heading(page)).toHaveText(first ?? '');
});
