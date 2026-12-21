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

// #2541: starting the timer sends focus to the bar, which is otherwise the whole page away.
test('starting the timed workout from the keyboard puts focus on the timer bar’s Pause', async ({ page }) => {
  await page.goto(DETAILS);
  const start = page.getByRole('button', { name: '▶ Start timed workout' });
  // Wait for hydration: until then Enter does nothing.
  await expect(async () => {
    await start.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('button', { name: 'Expand timer' })).toBeVisible({ timeout: 1_000 });
  }).toPass();

  // No key presses after the start to reach the bar's controls.
  await expect(page.getByRole('button', { name: 'Pause' })).toBeFocused();
});
