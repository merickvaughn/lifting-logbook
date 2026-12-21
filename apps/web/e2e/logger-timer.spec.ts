import { test, expect, type Page } from './fixtures';

// Mock API base. Host pinned to 127.0.0.1 (not localhost): IPv4-only dev servers + Windows
// localhost -> ::1 (#741). The PORT is injected per-run by playwright.config.ts (#746).
const MOCK_API = process.env.PLAYWRIGHT_MOCK_API_URL ?? 'http://127.0.0.1:3004';

// The timer runs in the workout logger (#2709): a lifter starts it at a set, logs the reps actually
// done beside its countdown, and a run started on the details page carries over to the logger.

test.beforeEach(async ({ request }) => {
  await request.get(`${MOCK_API}/__reset`);
});

/** The dock's phase and the set it names, as "<phase>|<sub-label>": what a lifter reads. */
async function dockPhase(page: Page): Promise<string> {
  const dock = page.getByRole('region', { name: 'Workout timer' });
  const phase = (await dock.locator('[class*="dockPhase"]').textContent()) ?? '';
  const sub = (await dock.locator('[class*="dockSub"]').textContent()) ?? '';
  return `${phase.trim()}|${sub.trim()}`;
}

test('runs the timer in the logger: start at a set, pause, skip, log the reps done, end (#2709)', async ({ page }) => {
  await page.goto('/macrocycle/1/workout/1');
  await page.getByRole('button', { name: 'Go to Squat' }).click();
  const sets = page.getByRole('region', { name: 'Working sets' });
  const dock = page.getByRole('region', { name: 'Workout timer' });
  await expect(dock).toBeHidden();

  await sets.getByRole('button', { name: 'Start timer at set 1' }).click();
  await expect(dock).toBeVisible();
  await expect(sets.locator('li[aria-current="step"]')).toContainText('Set 1');

  await dock.getByRole('button', { name: 'Pause' }).click();
  await dock.getByRole('button', { name: 'Resume' }).click();
  // Get ready, then the set, then its rest, which says what's up next.
  await dock.getByRole('button', { name: 'Skip' }).click();
  await dock.getByRole('button', { name: 'Skip' }).click();
  await expect(dock).toContainText(/Up next/i);

  // The reps actually done, logged as an untimed set is, while the rest counts down.
  const reps = sets.getByLabel('Set 1 reps');
  await reps.fill('4');
  await sets.getByRole('button', { name: 'Log set 1' }).click();
  await expect(sets.getByText(/× 4$/).first()).toBeVisible();
  await expect(dock).toBeVisible();

  await dock.getByRole('button', { name: 'End timer' }).click();
  await expect(dock).toBeHidden();
});

test('a run started on the details page carries over to the logger, and back (#2709)', async ({ page }) => {
  await page.goto('/macrocycle/1/workout/1/detail');
  await page.getByRole('button', { name: /warm-up/ }).first().click();
  await page.getByRole('button', { name: /^Start timer at .+ Set 1$/ }).first().click();
  const dock = page.getByRole('region', { name: 'Workout timer' });
  await expect(dock).toBeVisible();
  await dock.getByRole('button', { name: 'Pause' }).click();
  const onDetails = await dockPhase(page);

  await page.getByRole('link', { name: 'Start Logging', exact: true }).click();
  await expect(page).toHaveURL(/\/macrocycle\/1\/workout\/1$/);
  await expect(dock).toBeVisible();
  expect(await dockPhase(page)).toBe(onDetails);
  await expect(page.getByRole('region', { name: 'Working sets' }).locator('li[aria-current="step"]')).toContainText('Set 1');

  // Moved on in the logger, the run is where the logger left it on the details page.
  await dock.getByRole('button', { name: /^Skip/ }).first().click();
  const onLogger = await dockPhase(page);
  expect(onLogger).not.toBe(onDetails);
  await page.goto('/macrocycle/1/workout/1/detail');
  await expect(dock).toBeVisible();
  expect(await dockPhase(page)).toBe(onLogger);
});
