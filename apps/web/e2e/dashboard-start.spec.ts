import { test, expect } from './fixtures';

// #2871: a workout starts from its card on the macrocycle dashboard, without opening its details
// first. The component test covers which cards offer Start; this checks the link lands in the logger.

// Mock API base. Host pinned to 127.0.0.1 (not localhost): IPv4-only dev servers + Windows
// localhost -> ::1 (#741). The PORT is injected per-run by playwright.config.ts (#746).
const MOCK_API = process.env.PLAYWRIGHT_MOCK_API_URL ?? 'http://127.0.0.1:3004';

test.beforeEach(async ({ request }) => {
  await request.get(`${MOCK_API}/__reset`);
});

test('Start Logging on a card opens that workout’s logger', async ({ page }) => {
  await page.goto('/macrocycle/1');
  const start = page.getByRole('link', { name: /^Start Logging, / }).first();
  await expect(start).toBeVisible();
  const href = await start.getAttribute('href');
  expect(href).toMatch(/^\/macrocycle\/1\/workout\/\d+$/);

  await start.click();
  await expect(page).toHaveURL(new RegExp(`${href}$`));
  const workoutNum = href?.split('/').pop();
  await expect(page.getByRole('heading', { level: 1, name: new RegExp(`^Workout ${workoutNum}\\b`) })).toBeVisible();
});
