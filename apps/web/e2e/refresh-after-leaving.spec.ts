import { test, expect } from './fixtures';

// The logger refreshes its page after each write so that Back shows what was saved (#1773), and
// writes made while a refresh runs share one refresh after it (#3525). A lifter who leaves before
// that later refresh has run must still see the saved work on Back. This test answers the workout
// page's refreshes late, as a loaded server does: it reads the data at once and replies seconds
// later, so the refresh started by the first write carries the page from before the second.

const MOCK_API = process.env.PLAYWRIGHT_MOCK_API_URL ?? 'http://127.0.0.1:3004';
const REFRESH_REPLY_MS = 3000;

test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});

test('keeps a moved workout date on Back when the move landed during a refresh (#3525)', async ({ page, request }) => {
  await request.get(`${MOCK_API}/__reset?withJourney=true`);
  await page.goto('/macrocycle/1/workout/1');
  await page.route(/\/macrocycle\/1\/workout\/1(\?|$)/, async (route) => {
    const headers = route.request().headers();
    if (headers['rsc'] !== '1' || headers['next-router-prefetch']) return route.continue();
    // A loaded dev server can reset this side request (ECONNRESET, 1 in 10 local repeats). Retry
    // once, then let the page's own request through unslowed rather than fail the test here.
    const response = await route.fetch().catch(() => route.fetch()).catch(() => null);
    if (!response) return route.continue();
    await new Promise((resolve) => setTimeout(resolve, REFRESH_REPLY_MS));
    await route.fulfill({ response });
  });
  const date = page.getByLabel('Date', { exact: true });
  // A date typed before React hydrates the field changes the page but not React's state (#2924).
  await expect
    .poll(() => date.evaluate((el) => Object.keys(el).some((key) => key.startsWith('__reactProps'))))
    .toBe(true);
  // Moves the workout, which starts a refresh that reads the workout on 2025-01-02.
  await date.fill('2025-01-02');
  await page.getByLabel('Body weight (lbs)', { exact: true }).fill('181');
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('button', { name: 'Save body weight' })).toBeVisible();

  // Moves it again while that refresh is out.
  const moved = page.waitForRequest(
    (req) => req.method() === 'PATCH' && req.url().endsWith('/workouts/1/reschedule') && req.postDataJSON()?.newDate === '2025-01-03',
  );
  await date.fill('2025-01-03');
  await moved;
  await expect(page.getByText('The workout is now on 2025-01-03. Your weigh-in of 181 lbs is still on 2025-01-02.')).toBeVisible();

  await page.getByRole('link', { name: 'Past weigh-ins' }).click();
  await expect(page).toHaveURL(/\/history\?tab=measurements/, { timeout: 15000 });
  await page.goBack();
  await expect(page.getByLabel('Date', { exact: true })).toHaveValue('2025-01-03', { timeout: REFRESH_REPLY_MS + 5000 });
});
