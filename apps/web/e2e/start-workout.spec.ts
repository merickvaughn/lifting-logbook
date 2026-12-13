import { test, expect } from '@playwright/test';

// "+ Workout" in the top nav starts a non-cycle workout from any screen (#1577).

// Mock API base. Host pinned to 127.0.0.1 (not localhost): IPv4-only dev servers + Windows
// localhost -> ::1 (#741). The PORT is injected per-run by playwright.config.ts (#746).
const MOCK_API = process.env.PLAYWRIGHT_MOCK_API_URL ?? 'http://127.0.0.1:3004';

test.beforeEach(async ({ request }) => {
  await request.get(`${MOCK_API}/__reset`);
});

for (const route of ['/calendar', '/settings']) {
  test(`starts a non-cycle workout from ${route}`, async ({ page }) => {
    await page.goto(route);
    await page.getByRole('navigation', { name: 'Primary' }).getByRole('link', { name: '+ Workout' }).click();

    await expect(page).toHaveURL(/\/non-cycle\/new$/);
    await expect(page.getByRole('heading', { level: 1, name: 'New non-cycle workout' })).toBeVisible();
  });
}

test('+ Workout starts a fresh workout after the first set of another', async ({ page }) => {
  await page.goto('/non-cycle/new');
  const main = page.getByRole('main');
  await main.getByLabel('Lift').fill('squat');
  await main.getByLabel('Weight (lbs)').fill('245');
  await main.getByLabel('Reps').fill('3');
  await main.getByRole('button', { name: 'Save set' }).click();
  await expect(page.getByRole('heading', { level: 1, name: /^Non-cycle workout \d+$/ })).toBeVisible();

  await page.getByRole('navigation', { name: 'Primary' }).getByRole('link', { name: '+ Workout' }).click();

  await expect(page).toHaveURL(/\/non-cycle\/new$/);
  await expect(page.getByRole('heading', { level: 1, name: 'New non-cycle workout' })).toBeVisible();
  await expect(main.getByRole('button', { name: 'Delete workout' })).toHaveCount(0);
});

test('the nav still fits a phone with + Workout in its menu', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto('/calendar');
  // At phone width the links are behind Menu (#2191).
  await page.getByRole('button', { name: 'Menu' }).click();
  await expect(page.getByRole('link', { name: '+ Workout' })).toBeVisible();

  const { scrollWidth, clientWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(scrollWidth).toBeLessThanOrEqual(clientWidth);
});
