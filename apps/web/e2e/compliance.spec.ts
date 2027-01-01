import { test, expect, expectHydrated } from './fixtures';

// Mock API base. Host pinned to 127.0.0.1 (not localhost): IPv4-only dev servers + Windows
// localhost -> ::1 (#741). The PORT is injected per-run by playwright.config.ts so concurrent
// worktree runs don't collide (#746); the literal is a fallback for a bare `playwright test`.
const MOCK_API = process.env.PLAYWRIGHT_MOCK_API_URL ?? 'http://127.0.0.1:3004';

test.beforeEach(async ({ request }) => {
  await request.get(`${MOCK_API}/__reset`);
});

// Program compliance (#3339): the dashboard line, its section on History and the goal in Settings.
// The mock serves a fixed quarter (12 of 14 done) against the saved goal.

// spec: requirement-322, requirement-323
test('the dashboard line says how it stands against the goal, and links to the section on History', async ({ page }) => {
  await page.goto('/macrocycle/1');
  await expect(page.getByText('Below your goal')).toBeVisible();
  await page.getByRole('link', { name: '86% of workouts done · goal 90%' }).click();
  await expect(page).toHaveURL(/\/history#compliance$/);
  const section = page.getByRole('region', { name: 'Program compliance' });
  await expect(section.getByText('Below your goal')).toBeVisible();
  await expect(section.getByText('12 of 14 due workouts done in the last 91 days, in all your programs.', { exact: false })).toBeVisible();
});

// spec: requirement-353
test('History names each missed workout, and one in the current macrocycle opens it', async ({ page }) => {
  await page.goto('/history');
  const section = page.getByRole('region', { name: 'Program compliance' });
  await expect(section.getByRole('heading', { name: 'Missed workouts' })).toBeVisible();
  await expect(section.getByText('Skipped: Excessive fatigue')).toBeVisible();
  await section.getByRole('link', { name: /macrocycle 1, workout 3/ }).click();
  await expect(page).toHaveURL(/\/macrocycle\/1\/workout\/3$/);
});

// spec: requirement-321, requirement-322
test('the goal saved in Settings is the one the dashboard measures against', async ({ page }) => {
  await page.goto('/settings/schedule');
  const goal = page.getByLabel('Goal, in percent of due workouts done');
  await expect(goal).toHaveValue('90');
  // Typed before hydration, the value would be reset (#3042).
  await expectHydrated(goal);
  await goal.fill('80');
  await page.getByRole('button', { name: 'Save goal' }).click();
  await expect(page.getByText(/^Saved at /)).toBeVisible();

  await page.goto('/macrocycle/1');
  await expect(page.getByRole('link', { name: '86% of workouts done · goal 80%' })).toBeVisible();
  await expect(page.getByText('Meets your goal')).toBeVisible();

  // An empty goal goes back to the default, which the field then shows (found by the usability test).
  await page.goto('/settings/schedule');
  await expectHydrated(goal);
  await goal.fill('');
  await page.getByRole('button', { name: 'Save goal' }).click();
  await expect(goal).toHaveValue('90');
  await page.goto('/macrocycle/1');
  await expect(page.getByRole('link', { name: '86% of workouts done · goal 90%' })).toBeVisible();
});

// spec: requirement-320, requirement-324
test('a skip with a legitimate reason is counted on History, and a recurring one carries its note', async ({ page }) => {
  await page.goto('/macrocycle/1/workout/2/detail');
  await page.getByRole('button', { name: '⊘ Mark as Skipped' }).click();
  await page.getByLabel('Reason (optional)').selectOption('Illness');
  await page.getByRole('button', { name: 'Skip Workout' }).click();
  await expect(page.getByText('Reason for skipping: Illness')).toBeVisible();

  await page.goto('/history');
  const section = page.getByRole('region', { name: 'Program compliance' });
  // The reasons' list, after the missed workouts' (#3492), which names a reason too.
  const items = section.getByRole('list').nth(1).getByRole('listitem');
  await expect(items.filter({ hasText: 'Excessive fatigue' })).toContainText(
    'Excessive fatigue has come up in 2 macrocycles. This can point at nutrition and recovery or training intensity and volume.',
  );
  await expect(items.filter({ hasText: 'Illness' })).toContainText('Illness (legitimate)1 workout');
  await expect(items.filter({ hasText: 'Travel' })).not.toContainText('legitimate');
});

test('the dashboard shows no line when nothing was due', async ({ page, request }) => {
  await request.get(`${MOCK_API}/__reset?withNothingDue=true`);
  await page.goto('/macrocycle/1');
  await expect(page.getByRole('heading', { name: 'Macrocycle 1' })).toBeVisible();
  await expect(page.getByText(/of workouts done/)).toHaveCount(0);
});
