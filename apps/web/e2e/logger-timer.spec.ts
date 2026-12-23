import { test, expect, clickOnceHydrated, type Page } from './fixtures';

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
  await dock.getByRole('button', { name: /^(End set|Skip prep|Skip activation)$/ }).click();
  await dock.getByRole('button', { name: /^(End set|Skip prep|Skip activation)$/ }).click();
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

// The app counts a workout done once a set is logged, and the details page stops timing it then; the
// logger keeps its timer, so logging a set mid-run neither ends it nor resets the logger.
test('the timer keeps running after a set is logged, on a workout that then counts as done (#2709)', async ({ page, request }) => {
  await request.get(`${MOCK_API}/__reset?withJourney=true`);
  await page.goto('/macrocycle/1/workout/1');
  // The journey's workouts plan chin-ups, so the day asks for body weight first.
  await page.getByLabel('Body weight (lbs)').fill('180');
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('button', { name: 'Go to Squat' }).click();
  const sets = page.getByRole('region', { name: 'Working sets' });
  const dock = page.getByRole('region', { name: 'Workout timer' });
  await sets.getByRole('button', { name: 'Start timer at set 1' }).click();
  await expect(dock).toBeVisible();

  await sets.getByRole('button', { name: 'Log set 1' }).click();
  await expect(sets.getByRole('button', { name: 'Edit set 1' })).toBeVisible();
  // Logging the set the timer is on starts its rest, which leads to set 2 (the owner's decision).
  await expect(dock).toContainText(/Up next/i);
  await expect(sets.locator('li[aria-current="step"]')).toContainText('Set 2');
  // The page as the server now renders it, with a set logged: the run is still here.
  await page.reload();
  // The first click after a reload can land before hydration and be lost (#2656).
  await clickOnceHydrated(
    page.getByRole('button', { name: 'Go to Squat' }),
    sets.getByRole('button', { name: 'Start timer at set 2' }),
  );
  await expect(dock).toBeVisible();
  await expect(sets.locator('li[aria-current="step"]')).toContainText('Set 2');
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
  await dock.getByRole('button', { name: /^(Skip|End set)/ }).first().click();
  const onLogger = await dockPhase(page);
  expect(onLogger).not.toBe(onDetails);
  await page.goto('/macrocycle/1/workout/1/detail');
  await expect(dock).toBeVisible();
  expect(await dockPhase(page)).toBe(onLogger);
});

// WCAG 2.2 SC 1.4.13: the icon button's name shows on keyboard focus, and Escape hides it without
// moving focus, since on a phone it covers the bar's lift line (#2730).
test("the paused bar's icon button shows its name on focus, and Escape hides it (#2730)", async ({ page }) => {
  await page.goto('/macrocycle/1/workout/1');
  await page.getByRole('button', { name: 'Go to Squat' }).click();
  await page.getByRole('region', { name: 'Working sets' }).getByRole('button', { name: 'Start timer at set 1' }).click();
  const dock = page.getByRole('region', { name: 'Workout timer' });
  await dock.getByRole('button', { name: 'Pause' }).click();
  // The icon comes just before Resume, so pausing moves neither Resume nor the main button (#2805).
  await dock.getByRole('button', { name: 'Resume' }).focus();
  await page.keyboard.press('Shift+Tab');
  const stay = dock.getByRole('button', { name: 'Skip prep, stay paused' });
  await expect(stay).toBeFocused();
  const tip = stay.locator('[data-tip]');
  await expect(tip).toBeVisible();
  await expect(tip).toHaveText('Skip prep, stay paused');

  await page.keyboard.press('Escape');
  await expect(tip).toBeHidden();
  await expect(stay).toBeFocused();
  // Shown again the next time it takes focus.
  await page.keyboard.press('Tab');
  await page.keyboard.press('Shift+Tab');
  await expect(tip).toBeVisible();

  // On hover, with focus elsewhere, Escape hides it too.
  await dock.getByRole('button', { name: 'Resume' }).focus();
  await stay.hover();
  await expect(tip).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(tip).toBeHidden();
  await expect(dock.getByRole('button', { name: 'Resume' })).toBeFocused();
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true });

  // WCAG 2.2 target size (minimum): the Timer settings link was 87 × 21 px (#2730).
  test('every control in the expanded timer is at least 24 × 24 px, paused too (#2730)', async ({ page }) => {
    await page.goto('/macrocycle/1/workout/1');
    await page.getByRole('button', { name: 'Go to Squat' }).click();
    await page.getByRole('region', { name: 'Working sets' }).getByRole('button', { name: 'Start timer at set 1' }).click();
    const dock = page.getByRole('region', { name: 'Workout timer' });
    await dock.getByRole('button', { name: 'Pause' }).click();
    await dock.getByRole('button', { name: 'Expand timer' }).click();
    const sheet = page.getByRole('dialog', { name: 'Workout timer' });
    await expect(sheet.getByRole('link', { name: 'Timer settings' })).toBeVisible();

    const controls = sheet.locator('button, a');
    const sizes = await controls.evaluateAll((els) =>
      els.map((el) => {
        const r = el.getBoundingClientRect();
        return { name: el.getAttribute('aria-label') || el.textContent?.trim(), width: r.width, height: r.height };
      }),
    );
    expect(sizes.length).toBeGreaterThan(5);
    for (const size of sizes) {
      expect(size.width, `${size.name} width`).toBeGreaterThanOrEqual(24);
      expect(size.height, `${size.name} height`).toBeGreaterThanOrEqual(24);
    }
  });
});
