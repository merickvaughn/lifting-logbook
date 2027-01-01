import { test, expect } from './fixtures';

// Mock API base. Host pinned to 127.0.0.1 (not localhost): IPv4-only dev servers + Windows
// localhost -> ::1 (#741). The PORT is injected per-run by playwright.config.ts so concurrent
// worktree runs don't collide (#746); the literal is a fallback for a bare `playwright test`.
const MOCK_API = process.env.PLAYWRIGHT_MOCK_API_URL ?? 'http://127.0.0.1:3004';

test.beforeEach(async ({ request }) => {
  await request.get(`${MOCK_API}/__reset`);
});

// ---------------------------------------------------------------------------
// Skip / Unskip workout
// ---------------------------------------------------------------------------

// spec: use-case-3
test('skip a workout from detail page — Skipped badge shown', async ({ page }) => {
  await page.goto('/macrocycle/1/workout/1/detail');

  // SkipForm trigger is visible for an upcoming (non-completed) workout
  const skipBtn = page.getByRole('button', { name: '⊘ Mark as Skipped' });
  await expect(skipBtn).toBeVisible();
  await skipBtn.click();

  // Expanded form appears with confirm button
  const confirmBtn = page.getByRole('button', { name: 'Skip Workout' });
  await expect(confirmBtn).toBeVisible();
  await page.getByLabel('Reason (optional)').selectOption('Travel');
  await page.getByLabel('Note (optional)').fill('Flight delayed');
  await confirmBtn.click();

  // After refresh, page shows Skipped badge, and the reason and note given (#2492, #3339)
  await expect(page.getByText('⊘ Skipped')).toBeVisible();
  await expect(page.getByText('Reason for skipping: Travel: Flight delayed')).toBeVisible();
  // Start Logging link hidden for skipped workouts
  await expect(page.getByRole('link', { name: 'Start Logging' })).not.toBeVisible();
  // Undo button is now shown
  await expect(page.getByRole('button', { name: '↩ Undo Skip' })).toBeVisible();
  // The skip takes the timer off the page, and the message and focus outlast that (#2472).
  await expect(page.getByRole('status').filter({ hasText: 'Workout skipped.' })).toBeVisible();
  await expect(page.getByRole('button', { name: '↩ Undo Skip' })).toBeFocused();
});

test('skip a workout — macrocycle dashboard card shows Skipped status', async ({ page, request }) => {
  // Pre-skip workout 1 via API so the dashboard reflects it
  await request.post(`${MOCK_API}/v1/programs/5-3-1/macrocycles/1/workouts/1/skip`);

  await page.goto('/macrocycle/1');
  await expect(page).toHaveURL(/\/macrocycle\/1/);

  // The grid renders one collapsible section per program week (issue #740); the mock
  // macrocycle's dates are in the past, so Week 1 (holding workout 1) starts collapsed —
  // expand it, then assert the workout card's Skipped badge.
  await page.getByRole('button', { name: 'Week 1', exact: true }).click();
  await expect(page.locator('text=Skipped').first()).toBeVisible();
});

test('the dashboard says which week is current: the first with a workout still to do (#1976)', async ({ page, request }) => {
  await page.goto('/macrocycle/1');
  // The mock macrocycle is all in the past, so no week is current.
  await expect(page.getByRole('heading', { name: 'Week 12' })).toBeVisible();
  await expect(page.getByText('Current week')).toHaveCount(0);

  // The program has one workout a week, so workout 5 is week 5's.
  await request.patch(`${MOCK_API}/v1/programs/5-3-1/macrocycles/1/workouts/5/reschedule`, {
    data: { newDate: '2099-01-05' },
  });
  await page.reload();
  const current = page.getByRole('button', { name: 'Week 5 Current week' });
  await expect(current).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByText('Current week')).toHaveCount(1);
});

test('undo skip — workout reverts to Upcoming/Missed status', async ({ page, request }) => {
  // Pre-skip workout 1
  await request.post(`${MOCK_API}/v1/programs/5-3-1/macrocycles/1/workouts/1/skip`, { data: { reason: 'Illness' } });

  await page.goto('/macrocycle/1/workout/1/detail');
  await expect(page.getByText('Reason for skipping: Illness')).toBeVisible();

  // Undo button visible for a skipped workout
  const undoBtn = page.getByRole('button', { name: '↩ Undo Skip' });
  await expect(undoBtn).toBeVisible();
  await undoBtn.click();

  // Confirm undo
  const confirmBtn = page.getByRole('button', { name: 'Undo Skip' });
  await expect(confirmBtn).toBeVisible();
  await confirmBtn.click();

  // After refresh, ⊘ Skipped is gone; Skip button is back
  await expect(page.getByText('⊘ Skipped')).not.toBeVisible();
  await expect(page.getByText(/Reason for skipping/)).toHaveCount(0);
  await expect(page.getByRole('button', { name: '⊘ Mark as Skipped' })).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: 'Skip undone.' })).toBeVisible();
  await expect(page.getByRole('button', { name: '⊘ Mark as Skipped' })).toBeFocused();
});

// ---------------------------------------------------------------------------
// Schedule-mode confirmation prompt
// ---------------------------------------------------------------------------

test('selecting a program with schedule set shows schedule-info step', async ({ page, request }) => {
  // Reset with a Mon/Wed/Fri schedule so the settings endpoint returns it
  await request.get(`${MOCK_API}/__reset?withSchedule=true`);

  await page.goto('/programs');

  // Open the switch dialog (multiple programs available; pick the first)
  await page.getByRole('button', { name: 'Choose This Program' }).first().click();
  await expect(page.getByRole('dialog')).toBeVisible();

  // Confirm switch
  await page.getByRole('button', { name: 'Confirm Switch' }).click();

  // Schedule-info step should appear
  await expect(page.getByText(/Workout dates have been distributed/i)).toBeVisible();
  await expect(page.getByText(/Mon \/ Wed \/ Fri/i)).toBeVisible();
  await expect(page.getByText(/3 workouts\/week/i)).toBeVisible();

  // Navigates to macrocycle when "Go to Macrocycle" is clicked
  await page.getByRole('button', { name: 'Go to Macrocycle' }).click();
  await expect(page).toHaveURL(/\/macrocycle\/1/);
});

test('selecting a program without schedule skips the schedule-info step', async ({ page }) => {
  // Default reset has workoutSchedule: null
  await page.goto('/programs');

  await page.getByRole('button', { name: 'Choose This Program' }).first().click();
  await expect(page.getByRole('dialog')).toBeVisible();

  await page.getByRole('button', { name: 'Confirm Switch' }).click();

  // Should navigate directly to macrocycle — no schedule-info step
  await expect(page).toHaveURL(/\/macrocycle\/1/, { timeout: 10_000 });
});
