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

// #2934: a 5/3/1 day lists ~20 sets, and its links used to sit below them, off screen. With the
// card at the top of the viewport, both links show without scrolling, at desktop and phone size.
for (const { width, height } of [
  { width: 1280, height: 900 },
  { width: 375, height: 812 },
]) {
  test(`a card’s Start Logging and Details show without scrolling at ${width}px (#2934)`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto('/macrocycle/1');
    const start = page.getByRole('link', { name: /^Start Logging, / }).first();
    await expect(start).toBeVisible();
    const card = page.locator('article').filter({ has: start });
    await card.evaluate((el) => el.scrollIntoView({ block: 'start' }));

    // With the card at the top (under the sticky header), the mock's first card ends below the
    // fold, where main put its links.
    const box = await card.boundingBox();
    expect((box?.y ?? 0) + (box?.height ?? 0)).toBeGreaterThan(height);
    await expect(start).toBeInViewport({ ratio: 1 });
    await expect(card.getByRole('link', { name: /^Details, / })).toBeInViewport({ ratio: 1 });
  });
}
