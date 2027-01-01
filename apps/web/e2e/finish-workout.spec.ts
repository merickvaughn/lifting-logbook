import { test, expect, expectMovedOn, type Page } from './fixtures';

// Mock API base. Host pinned to 127.0.0.1 (not localhost): IPv4-only dev servers + Windows
// localhost -> ::1 (#741). The PORT is injected per-run by playwright.config.ts so concurrent
// worktree runs don't collide (#746); the literal is a fallback for a bare `playwright test`.
const MOCK_API = process.env.PLAYWRIGHT_MOCK_API_URL ?? 'http://127.0.0.1:3004';

// Finish workout offers to set up a training max for a lift the workout logged without one
// (#1246, #1272). The mock reports workout 1's deadlift as missing a max.

test.beforeEach(async ({ request }) => {
  await request.get(`${MOCK_API}/__reset?withWorkoutMissingMax=true`);
});

/**
 * Logs every planned set of workout 1 (squat, then deadlift), so Finish workout shows. The squat
 * logs as planned, so Finish has no max reset to offer for it (#1580). The deadlift gets a typed
 * weight: with no max, it plans at 0.
 */
async function logEverySet(page: Page) {
  await page.goto('/macrocycle/1/workout/1');
  for (const lift of ['Squat', 'deadlift']) {
    await page.getByRole('button', { name: `Go to ${lift}` }).click();
    const sets = page.getByRole('region', { name: 'Working sets' });
    const log = sets.getByRole('button', { name: 'Log' });
    for (let left = 3; left > 0; left--) {
      await expect(log).toHaveCount(left);
      if (lift === 'deadlift') await sets.getByLabel('Weight in lbs').first().fill('250');
      await log.first().click();
    }
    await expectMovedOn(page, lift);
  }
}

// spec: use-case-17
test('asks about the lift without a max, and saves it with Set up all', async ({ page }) => {
  await logEverySet(page);
  await page.getByRole('button', { name: 'Finish workout' }).first().click();

  const dialog = page.getByRole('dialog', { name: 'New lifts need a training max' });
  const weight = dialog.getByLabel('Deadlift training max', { exact: true });
  await expect(weight).toBeFocused();
  await expect(weight).toHaveValue('250');
  await expect(dialog.getByText('Estimated from 250 lbs × 5 on 6 Jan 2025')).toBeVisible();

  const saved = page.waitForRequest((req) => req.method() === 'PATCH' && req.url().endsWith('/training-maxes'));
  await dialog.getByRole('button', { name: 'Set up all' }).click();

  expect((await saved).postDataJSON()).toEqual({ maxes: [{ lift: 'deadlift', weight: 250, unit: 'lbs' }] });
  await expect(page).toHaveURL(/\/macrocycle\/1$/);
});

test('leaves without saving on Not now', async ({ page }) => {
  await logEverySet(page);
  await page.getByRole('button', { name: 'Finish workout' }).first().click();

  await page.getByRole('dialog').getByRole('button', { name: 'Not now' }).click();

  // The dashboard says the workout finished, with focus on the message rather than <body> (#2198).
  const status = page.getByRole('status').filter({ hasText: 'Workout 1 finished.' });
  await expect(status).toBeVisible();
  await expect(status).toBeFocused();
  await expect(page).toHaveURL(/\/macrocycle\/1$/);
});

// #2051: a workout ended with sets left keeps them unlogged: End workout writes no set, and History
// lists the one set logged. Under withJourney the mock's History lists only the sets it is sent.
// spec: quality-20
test('ends a partly logged workout, leaving the rest unlogged', async ({ page, request }) => {
  await request.get(`${MOCK_API}/__reset?withJourney=true`);
  // History's rows for workout 1, by lift, before and after: the mock seeds one of each.
  const workout1 = page.getByRole('row', { name: /^2025-01-06 / });
  const history = async () => {
    await page.goto('/history');
    await expect(workout1.first()).toBeVisible();
    const count = (lift: RegExp) => workout1.filter({ hasText: lift }).count();
    return { squat: await count(/squat/i), deadlift: await count(/deadlift/i), chinUp: await count(/chin-up/i) };
  };
  const before = await history();
  await page.goto('/macrocycle/1/workout/1');
  // The journey's workouts plan chin-ups, so the day asks for body weight first.
  await page.getByLabel('Body weight (lbs)').fill('180');
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('button', { name: 'Go to Squat' }).click();
  const sets = page.getByRole('region', { name: 'Working sets' });
  const logged = page.waitForRequest((req) => req.method() === 'POST' && req.url().endsWith('/lift-records'));
  await sets.getByRole('button', { name: 'Log' }).first().click();
  expect((await logged).postDataJSON()).toMatchObject({ lift: 'Squat', setNum: 1 });
  await expect(sets.getByRole('button', { name: 'Log' })).toHaveCount(2);

  // Not ended yet, its details page reads Partly logged and still leads back in (#2851). In
  // another tab, so the logger keeps its place.
  const details = await page.context().newPage();
  await details.goto('/macrocycle/1/workout/1/detail');
  await expect(details.getByText('Partly logged', { exact: true })).toBeVisible();
  await expect(details.getByRole('link', { name: 'Continue Logging' })).toBeVisible();
  await details.close();

  // Named for what it leads to once a set is logged, with no sideways scrolling (#2176).
  await page.setViewportSize({ width: 320, height: 812 });
  await expect(page.getByRole('button', { name: 'Overview and finish' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await page.getByRole('button', { name: 'Overview and finish' }).click();
  await expect(page.getByText(/^1 of 9 sets logged\. Finish workout appears once every set is logged/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Finish workout' })).toHaveCount(0);
  const writes: string[] = [];
  page.on('request', (req) => {
    if (req.url().includes('/lift-records') && req.method() !== 'GET') writes.push(`${req.method()} ${req.url()}`);
  });
  page.once('dialog', (d) => {
    expect(d.message()).toBe('End the workout with 8 sets unlogged? They stay unlogged, and you can still log them here later.');
    void d.accept();
  });
  const ended = page.waitForRequest((req) => req.method() === 'PUT' && req.url().endsWith('/macrocycles/1/workouts/1/end'));
  await page.getByRole('button', { name: 'End workout' }).click();

  await ended;
  await expect(page).toHaveURL(/\/macrocycle\/1$/);
  expect(writes).toEqual([]);
  // Ended, with sets unlogged, it reads as done (#2051, #2851).
  await page.goto('/macrocycle/1/workout/1/detail');
  await expect(page.getByText('✓ Done', { exact: true })).toBeVisible();

  // The one squat set logged is listed; the sets left unlogged add nothing.
  expect(await history()).toEqual({ ...before, squat: before.squat + 1 });
});
