import { test, expect, type Page } from './fixtures';

// Mock API base. Host pinned to 127.0.0.1 (not localhost): IPv4-only dev servers + Windows
// localhost -> ::1 (#741). The PORT is injected per-run by playwright.config.ts (#746).
const MOCK_API = process.env.PLAYWRIGHT_MOCK_API_URL ?? 'http://127.0.0.1:3004';

// The banner for a workout left unfinished (#3395): workout 1 has a logged set and no end mark.
// The set is logged through the mock API, so the test starts on the next visit to the app.

test.beforeEach(async ({ request }) => {
  // withGroups keeps a logged set with its workout, so the dashboard counts workout 1 as started.
  await request.get(`${MOCK_API}/__reset?withGroups=true`);
  const logged = await request.post(`${MOCK_API}/v1/programs/5-3-1/lift-records`, {
    data: { macrocycleNum: 1, workoutNum: 1, date: '2025-01-06', lift: 'Squat', setNum: 1, weight: 200, reps: 5 },
  });
  expect(logged.status()).toBe(201);
});

const banner = (page: Page) => page.getByRole('complementary', { name: 'Unfinished workout' });

// spec: requirement-334
test('shows on the next visit, links to the workout, and stays gone once dismissed', async ({ page }) => {
  await page.goto('/history');
  await expect(banner(page)).toContainText("Workout 1 isn't finished.");
  await expect(banner(page).getByRole('link', { name: 'Go to workout 1' })).toHaveAttribute('href', '/macrocycle/1/workout/1');

  await banner(page).getByRole('button', { name: 'Dismiss for this workout' }).click();
  await expect(banner(page)).toHaveCount(0);

  await page.reload();
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(banner(page)).toHaveCount(0);
});

test('shows nothing once the workout is finished', async ({ page, request }) => {
  expect((await request.put(`${MOCK_API}/v1/programs/5-3-1/macrocycles/1/workouts/1/end`)).status()).toBe(204);
  await page.goto('/history');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(banner(page)).toHaveCount(0);
});

test('shows nothing with the reminders switched off in Settings → Reminders', async ({ page }) => {
  await page.goto('/settings/reminders');
  // The banner shows here until the switch goes off.
  await expect(banner(page)).toBeVisible();
  await page.getByRole('checkbox', { name: 'Remind me about an unfinished workout' }).uncheck();
  await expect(page.getByRole('status')).toHaveText('Reminders off, saved');

  await page.goto('/history');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(banner(page)).toHaveCount(0);
});
