import { test, expect, clickOnceHydrated, expectHydrated, type BrowserContext, type Page } from './fixtures';

// The "How to" video link beside a lift (#2284, #2292): a plain link that opens in a new tab,
// loads nothing from YouTube until it is tapped, and leaves the workout as it was.

// Mock API base. Host pinned to 127.0.0.1 (not localhost): IPv4-only dev servers + Windows
// localhost -> ::1 (#741). The PORT is injected per-run by playwright.config.ts (#746).
const MOCK_API = process.env.PLAYWRIGHT_MOCK_API_URL ?? 'http://127.0.0.1:3004';

const VIDEO_HOSTS = /(^|\.)(youtube\.com|youtu\.be|ytimg\.com|google\.com|googlevideo\.com|gstatic\.com)$/;

test.beforeEach(async ({ request }) => {
  await request.get(`${MOCK_API}/__reset`);
});

/** Every request the context makes to a YouTube or Google host, from now on. */
function videoRequests(context: BrowserContext): string[] {
  const seen: string[] = [];
  context.on('request', (req) => {
    if (VIDEO_HOSTS.test(new URL(req.url()).hostname)) seen.push(req.url());
  });
  return seen;
}

/** Answers YouTube in the new tab without the network, so the test never reaches the real site. */
async function stubYouTube(context: BrowserContext) {
  await context.route(/^https:\/\/(www\.)?(youtube\.com|youtu\.be)\//, (route) =>
    route.fulfill({ contentType: 'text/html', body: '<title>video</title>' }),
  );
}

const draft = (page: Page) =>
  page.evaluate(() => JSON.stringify(Object.entries(localStorage).sort(([a], [b]) => a.localeCompare(b))));

test('the cycle logger links each lift’s video without loading it, and keeps the sets typed', async ({
  page,
  context,
}) => {
  const requests = videoRequests(context);
  await stubYouTube(context);
  await page.goto('/macrocycle/1/workout/1');

  const sets = page.getByRole('region', { name: 'Working sets' });
  await sets.getByLabel('Weight in lbs').first().fill('245');

  const link = page.getByRole('link', { name: /^How to: squat, .* opens in a new tab$/i });
  await expect(link).toBeVisible();
  // `Squat` is a catalog spelling of Back Squat, so the link is its curated video, not a search (#2339).
  await expect(link).toHaveAttribute('href', 'https://www.youtube.com/watch?v=x0tjZRfF3Wg');
  await expect(link).toHaveAttribute('target', '_blank');
  await expect(link).toHaveAttribute('rel', 'noopener noreferrer');

  // At least 24 by 24 CSS px (WCAG 2.2 SC 2.5.8).
  const box = await link.boundingBox();
  expect(box?.width).toBeGreaterThanOrEqual(24);
  expect(box?.height).toBeGreaterThanOrEqual(24);

  // Nothing from YouTube or Google before a tap.
  expect(requests).toEqual([]);

  const [video] = await Promise.all([context.waitForEvent('page'), link.click()]);
  await video.waitForLoadState();
  expect(new URL(video.url()).hostname).toMatch(/youtube\.com|youtu\.be/);

  // The logger is still open with the weight typed.
  await expect(sets.getByLabel('Weight in lbs').first()).toHaveValue('245');
});

test('offline, the link still shows and following it leaves the saved draft as it was', async ({ page, context }) => {
  await stubYouTube(context);
  await page.goto('/macrocycle/1/workout/1');
  await page.getByRole('region', { name: 'Working sets' }).getByLabel('Weight in lbs').first().fill('245');

  await context.setOffline(true);
  const link = page.getByRole('link', { name: /^How to: squat, /i });
  await expect(link).toBeVisible();

  const before = await draft(page);
  const [video] = await Promise.all([context.waitForEvent('page'), link.click()]);
  await video.close();
  expect(await draft(page)).toBe(before);
  await context.setOffline(false);
});

test('+ Workout links the video for the lift the field names', async ({ page, context }) => {
  const requests = videoRequests(context);
  await stubYouTube(context);
  await page.goto('/non-cycle/new');

  await page.getByRole('combobox', { name: 'Lift' }).fill('Bench Press');
  // Leaving the field settles the name, as a lifter moving on to the weight does.
  await page.getByRole('combobox', { name: 'Lift' }).press('Tab');
  const link = page.getByRole('link', { name: /^How to: Bench Press, .* opens in a new tab$/ });
  await expect(link).toBeVisible();
  expect(requests).toEqual([]);

  const [video] = await Promise.all([context.waitForEvent('page'), link.click()]);
  await video.waitForLoadState();
  expect(new URL(video.url()).hostname).toMatch(/youtube\.com|youtu\.be/);
  await expect(page.getByRole('combobox', { name: 'Lift' })).toHaveValue('Bench Press');
});

// #2293: the lifter's own link, set in Manage Lifts, shows in place of the catalog's everywhere.
// One test per place: as a single test, its five page loads ran past the 30 s budget on a loaded
// machine with no step stuck (#3072).
const OWN_LINK = 'https://www.instagram.com/p/squat-form/';
const ownSquatLink = (page: Page) =>
  page.getByRole('link', { name: /^How to \(instagram\.com\): .*squat, your video link, opens in a new tab$/i });

test('a link set in Manage Lifts shows in the logger and opens from there', async ({ page, context }) => {
  await context.route(/^https:\/\/www\.instagram\.com\//, (route) =>
    route.fulfill({ contentType: 'text/html', body: '<title>own video</title>' }),
  );

  await page.goto('/macrocycle/1/workout/1/detail/manage-lifts/edit/Squat');
  await page.getByLabel('Your how-to video link (optional)').fill(OWN_LINK);
  await page.getByRole('button', { name: 'Save Changes' }).click();
  await expect(page).toHaveURL(/\/detail\/manage-lifts$/);

  await page.goto('/macrocycle/1/workout/1');
  const own = ownSquatLink(page);
  await expect(own).toHaveAttribute('href', OWN_LINK);
  const [video] = await Promise.all([context.waitForEvent('page'), own.click()]);
  await video.waitForLoadState();
  expect(video.url()).toBe(OWN_LINK);
});

// Manage Lifts saves the Squat link under `Squat` (manage-lifts-edit.spec.ts), so this stores it there.
test('the lifter’s own link shows on the lift’s page', async ({ page }) => {
  const saved = await page.request.patch(`${MOCK_API}/v1/lifts/Squat/metadata`, { data: { demoUrl: OWN_LINK } });
  expect(saved.ok()).toBe(true);

  await page.goto('/macrocycle/1/workout/1/detail/Squat');
  await expect(ownSquatLink(page)).toHaveAttribute('href', OWN_LINK);
});

test('+ Workout shows the lifter’s own link for a lift typed by name', async ({ page }) => {
  // This stores a link under a catalog id and types the lift's name.
  const BENCH_LINK = 'https://www.instagram.com/p/bench-form/';
  const saved = await page.request.patch(`${MOCK_API}/v1/lifts/bench-press/metadata`, { data: { demoUrl: BENCH_LINK } });
  expect(saved.ok()).toBe(true);

  await page.goto('/non-cycle/new');
  await page.getByRole('combobox', { name: 'Lift' }).fill('Bench Press');
  await page.getByRole('combobox', { name: 'Lift' }).press('Tab');
  await expect(
    page.getByRole('link', { name: 'How to (instagram.com): Bench Press, your video link, opens in a new tab' }),
  ).toHaveAttribute('href', BENCH_LINK);
});

// #2293: the whole trip from a lift in the logger to its video link and back. Deadlift is the
// workout's second lift, so landing back on it isn't only the logger opening on its first.
test('Change sets and clears a lift’s link from the workout, and keeps the sets typed', async ({ page }) => {
  const LINK = 'https://www.instagram.com/p/deadlift-form/';
  await page.goto('/macrocycle/1/workout/1');
  const heading = page.getByRole('heading', { level: 2, name: 'Deadlift' });
  // The first click after the load can land before hydration and be lost, leaving the logger on
  // Squat (#3042).
  await clickOnceHydrated(page.getByRole('button', { name: 'Go to Deadlift' }), heading);
  const weight = page.getByRole('region', { name: 'Working sets' }).getByLabel('Weight in lbs').first();
  await weight.fill('275');

  const change = page.getByRole('link', { name: 'Change the how-to link for Deadlift' });
  const input = page.getByLabel('Your how-to video link (optional)');
  const save = page.getByRole('button', { name: 'Save Changes' });

  // At least 24 by 24 CSS px (WCAG 2.2 SC 2.5.8).
  const box = await change.boundingBox();
  expect(box?.width).toBeGreaterThanOrEqual(24);
  expect(box?.height).toBeGreaterThanOrEqual(24);

  await change.click();
  await expect(page).toHaveURL(/\/detail\/manage-lifts\/edit\/deadlift\?from=workout$/);
  await expect(input).toBeFocused();
  await expect(input).toBeInViewport({ ratio: 1 });
  // Nothing, the sticky header included, is over the field.
  const uncovered = await input.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return [r.top + 1, r.bottom - 1].every((y) => document.elementFromPoint(r.left + r.width / 2, y) === el);
  });
  expect(uncovered).toBe(true);
  // As a friend sends it, with no https://, which Save puts in front.
  await page.keyboard.type('www.instagram.com/p/deadlift-form/');
  await save.click();

  await expect(page).toHaveURL(/\/macrocycle\/1\/workout\/1\?lift=deadlift$/);
  await expect(heading).toBeVisible();
  const own = page.getByRole('link', { name: /^How to \(instagram\.com\): Deadlift, your video link/ });
  await expect(own).toHaveAttribute('href', LINK);
  await expect(weight).toHaveValue('275');

  await change.click();
  await expect(input).toHaveValue(LINK);
  await input.fill('');
  await save.click();

  await expect(page).toHaveURL(/\/macrocycle\/1\/workout\/1\?lift=deadlift$/);
  await expect(page.getByRole('link', { name: /^How to: Deadlift, / })).toBeVisible();
  await expect(own).toHaveCount(0);
  await expect(weight).toHaveValue('275');

  // Leaving without saving goes back to the same lift too.
  await change.click();
  await page.getByRole('link', { name: '← Back to workout' }).click();
  await expect(heading).toBeVisible();
  await expect(weight).toHaveValue('275');
});

// The workout plans `deadlift`; another program saved the link and a progression as `Deadlift`.
test('Change clears a link stored under the lift’s other spelling, and keeps that one’s settings', async ({ page }) => {
  const link = 'https://www.instagram.com/p/deadlift-form/';
  const metadata = (lift: string) => `${MOCK_API}/v1/lifts/${lift}/metadata`;
  await page.request.patch(metadata('Deadlift'), { data: { demoUrl: link, progression: 'double' } });

  await page.goto('/macrocycle/1/workout/1?lift=deadlift');
  const own = page.getByRole('link', { name: /^How to \(instagram\.com\): Deadlift, your video link/ });
  await expect(own).toHaveAttribute('href', link);

  // The first click after the load can land before hydration and be lost (#3042).
  const input = page.getByLabel('Your how-to video link (optional)');
  await clickOnceHydrated(page.getByRole('link', { name: 'Change the how-to link for Deadlift' }), input);
  await expect(input).toHaveValue(link);
  await expect(page.getByLabel('Progression', { exact: true })).toHaveValue('double');
  // When the Change link loaded the edit page in full, hydration puts the stored link back into a
  // field cleared before it, and a Save clicked before it is lost (#3042).
  await expectHydrated(input);
  await input.fill('');
  await page.getByRole('button', { name: 'Save Changes' }).click();

  await expect(page.getByRole('link', { name: /^How to: Deadlift, / })).toBeVisible();
  await expect(own).toHaveCount(0);
  for (const lift of ['Deadlift', 'deadlift']) {
    expect(await (await page.request.get(metadata(lift))).json()).toMatchObject({ demoUrl: null, progression: 'double' });
  }
});
