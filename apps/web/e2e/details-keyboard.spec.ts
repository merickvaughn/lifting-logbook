import { test, expect, type Locator, type Page } from './fixtures';

// Mock API base, as in timer.spec.ts (#741, #746).
const MOCK_API = process.env.PLAYWRIGHT_MOCK_API_URL ?? 'http://127.0.0.1:3004';
const DETAILS = '/macrocycle/1/workout/1/detail';

test.beforeEach(async ({ request }) => {
  await request.get(`${MOCK_API}/__reset`);
});

/** Presses Tab until `target` has focus, and returns how many presses that took (or `limit` + 1). */
async function tabsTo(page: Page, target: Locator, limit = 80): Promise<number> {
  for (let presses = 1; presses <= limit; presses += 1) {
    await page.keyboard.press('Tab');
    if (await target.evaluate((el) => el === document.activeElement)) return presses;
  }
  return limit + 1;
}

// #2553: the way to start logging comes before the plan, whose every set has a timer button. From
// the top, the header's eleven stops come first (16 Tabs in all), so the bound is checked from the
// skip link, which the issue allows: the first Tab, then Enter.
test('past the skip link, Start Logging is at most 15 Tabs away, and the set timers still follow', async ({ page }) => {
  await page.goto(DETAILS);
  const startLogging = page.getByRole('link', { name: 'Start Logging (untimed)' });
  await expect(startLogging).toBeVisible();

  const skip = page.getByRole('link', { name: 'Skip to main content' });
  await expect(async () => {
    // Back to the top: with nothing focused, Tab starts at the document's first stop.
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.press('Tab');
    await expect(skip).toBeFocused({ timeout: 1_000 });
    await page.keyboard.press('Enter');
    await expect(page.getByRole('main')).toBeFocused({ timeout: 1_000 });
  }).toPass();

  expect(await tabsTo(page, startLogging)).toBeLessThanOrEqual(15);

  // Each set's own timer button is still a Tab stop, further on, once its lift is open.
  const firstLift = page.locator('button[aria-expanded]').filter({ hasText: 'Training max' }).first();
  expect(await tabsTo(page, firstLift)).toBeLessThanOrEqual(3);
  await page.keyboard.press('Enter');
  await expect(firstLift).toHaveAttribute('aria-expanded', 'true');
  const setTimer = page.getByRole('button', { name: /^Start timer at / }).first();
  expect(await tabsTo(page, setTimer)).toBeLessThanOrEqual(80);
});

// The usability test for #2541: a set's timer button focused by Tab sat under the fixed timer bar
// (WCAG 2.2 SC 2.4.11). The page's scroll padding now clears the bar.
test('with the timer running, each set timer Tab reaches is above the timer bar, not under it', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(DETAILS);
  await page.getByRole('button', { name: '▶ Start timed workout' }).click();
  const dock = page.getByRole('button', { name: 'Expand timer' });
  await expect(dock).toBeVisible();
  const lift = page.locator('button[aria-expanded]').filter({ hasText: 'Training max' }).first();
  // A click before hydration does nothing, so retry until the lift opens.
  await expect(async () => {
    if ((await lift.getAttribute('aria-expanded')) !== 'true') await lift.click();
    await expect(lift).toHaveAttribute('aria-expanded', 'true', { timeout: 1_000 });
  }).toPass();
  await lift.focus();

  // The bar slides in, so its top is read once it has stopped moving.
  const region = page.getByRole('region', { name: 'Workout timer' });
  let dockTop = Number.NaN;
  await expect(async () => {
    const first = await region.evaluate((el) => el.getBoundingClientRect().top);
    await page.waitForTimeout(250);
    dockTop = await region.evaluate((el) => el.getBoundingClientRect().top);
    expect(dockTop).toBe(first);
  }).toPass();

  const setTimers = page.getByRole('button', { name: /^Start timer at / });
  const count = await setTimers.count();
  expect(count).toBeGreaterThan(0);
  for (let i = 0; i < count; i += 1) {
    expect(await tabsTo(page, setTimers.nth(i), 10)).toBeLessThanOrEqual(10);
    const bottom = await setTimers.nth(i).evaluate((el) => el.getBoundingClientRect().bottom);
    // The focus ring is drawn 4px outside the button (`.focus-ring`), and it must clear the bar too.
    expect(bottom + 4).toBeLessThanOrEqual(dockTop);
  }
});

// Round 3 of the same test: a set's ▶ that starts the timer keeps focus, and the bar then slid in
// over it. The bar now scrolls the focused control clear when it appears.
test('a set timer that starts the timer near the bottom of the screen is scrolled clear of the bar', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(DETAILS);
  const lift = page.locator('button[aria-expanded]').filter({ hasText: 'Training max' }).first();
  await expect(async () => {
    if ((await lift.getAttribute('aria-expanded')) !== 'true') await lift.click();
    await expect(lift).toHaveAttribute('aria-expanded', 'true', { timeout: 1_000 });
  }).toPass();

  // The lowest set timer on the first screen, where the bar will land.
  const setTimers = page.getByRole('button', { name: /^Start timer at / });
  const bottoms = await setTimers.evaluateAll((els) => els.map((el) => el.getBoundingClientRect().bottom));
  const onScreen = bottoms.map((b, i) => ({ b, i })).filter(({ b }) => b <= 800);
  const lowest = onScreen.reduce((a, c) => (c.b > a.b ? c : a));
  expect(lowest.b).toBeGreaterThan(650);
  const target = setTimers.nth(lowest.i);
  await target.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Expand timer' })).toBeVisible();
  await expect(target).toBeFocused();

  const region = page.getByRole('region', { name: 'Workout timer' });
  await expect(async () => {
    const first = await region.evaluate((el) => el.getBoundingClientRect().top);
    await page.waitForTimeout(250);
    const top = await region.evaluate((el) => el.getBoundingClientRect().top);
    expect(top).toBe(first);
    const bottom = await target.evaluate((el) => el.getBoundingClientRect().bottom);
    expect(bottom + 4).toBeLessThanOrEqual(top);
  }).toPass();
});

// #2541: starting the timer sends focus to the bar, which is otherwise the whole page away.
test('starting the timed workout from the keyboard puts focus on the timer bar’s Pause', async ({ page }) => {
  await page.goto(DETAILS);
  const start = page.getByRole('button', { name: '▶ Start timed workout' });
  // Wait for hydration: until then Enter does nothing. Press only while no session shows, so a
  // retry can't hit Restart (whose confirm Playwright dismisses, leaving focus on the button).
  const dock = page.getByRole('button', { name: 'Expand timer' });
  await expect(async () => {
    if (!(await dock.isVisible())) {
      await start.focus();
      await page.keyboard.press('Enter');
    }
    await expect(dock).toBeVisible({ timeout: 1_000 });
  }).toPass();

  // No key presses after the start to reach the bar's controls.
  await expect(page.getByRole('button', { name: 'Pause' })).toBeFocused();
});
