import { test, expect } from './fixtures';

// Mock API base. Host pinned to 127.0.0.1 (not localhost): IPv4-only dev servers + Windows
// localhost -> ::1 (#741). The PORT is injected per-run by playwright.config.ts (#746).
const MOCK_API = process.env.PLAYWRIGHT_MOCK_API_URL ?? 'http://127.0.0.1:3004';

// spec: requirement-275
// A reload opens the logger on the lift that was shown, and a first visit on the first lift (#3013).

test.beforeEach(async ({ request }) => {
  await request.get(`${MOCK_API}/__reset`);
});

test('a reload opens the logger on the lift shown before it (#3013)', async ({ page }) => {
  await page.goto('/macrocycle/1/workout/1');
  const lift = page.locator('[data-position-heading]');
  const first = (await lift.textContent())?.trim();
  expect(first).toBeTruthy();

  const next = page.getByRole('button', { name: /^Next: / });
  const second = (await next.getAttribute('aria-label'))?.replace(/^Next: /, '') ?? (await next.textContent())?.replace(/^Next: /, '');
  await next.click();
  await expect(lift).toHaveText(second ?? '');
  expect(new URL(page.url()).pathname).toBe('/macrocycle/1/workout/1');

  await page.reload();
  await expect(page.locator('[data-position-heading]')).toHaveText(second ?? '');
  expect(second).not.toBe(first);
});

test('Back from another page opens the logger on the lift shown before leaving (#3013)', async ({ page }) => {
  await page.goto('/macrocycle/1/workout/1');
  const next = page.getByRole('button', { name: /^Next: / });
  const second = (await next.getAttribute('aria-label'))?.replace(/^Next: /, '');
  await next.click();
  await expect(page.locator('[data-position-heading]')).toHaveText(second ?? '');

  await page.getByRole('link', { name: /Workout details/ }).click();
  await expect(page).not.toHaveURL(/\/workout\/1(\?|$)/);
  await page.goBack();
  await expect(page.locator('[data-position-heading]')).toHaveText(second ?? '');
});

test('a first visit opens the logger on the workout’s first lift (#3013)', async ({ page }) => {
  await page.goto('/macrocycle/1/workout/1');
  const first = (await page.locator('[data-position-heading]').textContent())?.trim();
  await page.getByRole('button', { name: /^Next: / }).click();

  // Leaving and coming back by a link to the workout, not a reload, starts at the first lift.
  await page.goto('/macrocycle/1/workout/1');
  await expect(page.locator('[data-position-heading]')).toHaveText(first ?? '');
});
