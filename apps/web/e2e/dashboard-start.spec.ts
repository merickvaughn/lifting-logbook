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
    // A card in the week grid, not the Up next card at the top (#3057).
    const start = page.getByRole('link', { name: /^Start Logging, (?!up next)/ }).first();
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

// #3057: the next workout's own card can sit screens down, under the week's finished workouts, so
// an Up next card at the top carries its Start Logging. Workouts 1 and 2 are logged, so workout 3
// is next and its card in the week comes after two full days of sets.
// spec: requirement-276
for (const { width, height } of [
  { width: 1280, height: 800 },
  { width: 375, height: 812 },
]) {
  test(`the next workout’s Start Logging is on the first screen at ${width}px (#3057)`, async ({ page, request }) => {
    // withGroups makes the mock keep the sets logged below, so the dashboard counts them as logged.
    await request.get(`${MOCK_API}/__reset?withGroups=true`);
    for (const [workoutNum, date] of [
      [1, '2025-01-06'],
      [2, '2025-01-08'],
    ] as const) {
      const res = await request.post(`${MOCK_API}/v1/programs/5-3-1/lift-records`, {
        data: { program: '5-3-1', macrocycleNum: 1, workoutNum, date, lift: 'Squat', setNum: 1, weight: 200, reps: 5 },
      });
      expect(res.status()).toBe(201);
    }
    await page.setViewportSize({ width, height });
    await page.goto('/macrocycle/1');

    const upNext = page.getByRole('region', { name: 'Up next' });
    const start = upNext.getByRole('link', { name: /^Start Logging, up next, / });
    await expect(start).toHaveAttribute('href', '/macrocycle/1/workout/3');
    await expect(start).toBeInViewport({ ratio: 1 });
    await expect(upNext.getByRole('link', { name: /^Details, up next, / })).toBeInViewport({ ratio: 1 });
    expect(await page.evaluate(() => window.scrollY)).toBe(0);

    await start.click();
    await expect(page).toHaveURL(/\/macrocycle\/1\/workout\/3$/);
  });
}
