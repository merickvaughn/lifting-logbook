import { test, expect, clickOnceHydrated, expectMovedOn } from './fixtures';

// Mock API base. Host pinned to 127.0.0.1 (not localhost): IPv4-only dev servers + Windows
// localhost -> ::1 (#741). The PORT is injected per-run by playwright.config.ts so concurrent
// worktree runs don't collide (#746); the literal is a fallback for a bare `playwright test`.
const MOCK_API = process.env.PLAYWRIGHT_MOCK_API_URL ?? 'http://127.0.0.1:3004';

// Changing a planned workout from the logger (#1579): a set added past the plan logs held, a
// dropped set no longer holds up Finish workout.

test.beforeEach(async ({ request }) => {
  await request.get(`${MOCK_API}/__reset`);
});

// In the browser, not only jsdom: a click's own cursor placement must not undo the selection (#2466).
test('typing in a clicked weight or reps field replaces its number, and a second click edits it', async ({ page }) => {
  await page.goto('/macrocycle/1/workout/1');
  await page.getByRole('button', { name: 'Go to Squat' }).click();
  const sets = page.getByRole('region', { name: 'Working sets' });
  const weight = sets.getByLabel('Weight in lbs').first();
  const reps = sets.getByLabel('Reps').first();
  await expect(weight).not.toHaveValue('');

  await weight.click();
  await page.keyboard.type('225');
  await expect(weight).toHaveValue('225');
  // Already in the field, a click places the cursor, so one digit can still be changed.
  await weight.click();
  await page.keyboard.press('End');
  await page.keyboard.press('Backspace');
  await page.keyboard.type('7');
  await reps.click();
  await page.keyboard.type('4');

  const posted = page.waitForRequest((req) => req.method() === 'POST' && req.url().endsWith('/lift-records'));
  await sets.getByRole('button', { name: 'Log' }).first().click();
  expect((await posted).postDataJSON()).toMatchObject({ weight: 227, reps: 4 });
});

// In the browser, not only jsdom: focus must not fall to the page body between the press and the
// reload that drops the lift, which a disabled button caused (#2669).
// spec: use-case-2
test('removing a lift for today says so and focuses the next lift’s heading', async ({ page }) => {
  await page.goto('/macrocycle/1/workout/1');
  await page.getByRole('button', { name: 'Go to Squat' }).click();

  await page.getByRole('button', { name: 'Remove from today' }).focus();
  await page.keyboard.press('Enter');

  await expect(page.getByText('Removed Squat from today.')).toBeAttached();
  await expect(page.getByRole('button', { name: 'Go to Squat' })).toHaveCount(0);
  await expect(page.getByRole('heading', { level: 2, name: 'Deadlift' })).toBeFocused();
});

// spec: use-case-1
test('adds a set, logs it held, drops the sets left and finishes', async ({ page }) => {
  await page.goto('/macrocycle/1/workout/1');

  // Squat: its three planned sets, then one more.
  await page.getByRole('button', { name: 'Go to Squat' }).click();
  const sets = page.getByRole('region', { name: 'Working sets' });
  await sets.getByRole('button', { name: '+ Set' }).click();
  const log = sets.getByRole('button', { name: 'Log' });
  await expect(log).toHaveCount(4);

  for (let setNum = 1; setNum <= 4; setNum++) {
    const posted = page.waitForRequest(
      (req) => req.method() === 'POST' && req.url().endsWith('/lift-records') && req.postDataJSON()?.setNum === setNum,
    );
    await sets.getByLabel('Weight in lbs').first().fill('250');
    await log.first().click();
    const body = (await posted).postDataJSON();
    // Only the added set is held: the planned ones move the max as they always did.
    if (setNum === 4) expect(body).toMatchObject({ lift: 'Squat', setNum: 4, holdsMax: true });
    else expect(body).not.toHaveProperty('holdsMax');
  }
  await expectMovedOn(page, 'Squat');

  // Deadlift: one set logged, the other two dropped for today.
  await page.getByRole('button', { name: 'Go to deadlift' }).click();
  await sets.getByLabel('Weight in lbs').first().fill('250');
  await sets.getByRole('button', { name: 'Log' }).first().click();
  await expect(sets.getByRole('button', { name: 'Log' })).toHaveCount(2);
  await expect(page.getByRole('button', { name: 'Finish workout' })).toHaveCount(0);

  await sets.getByRole('button', { name: 'Skip set 2 today' }).click();
  await sets.getByRole('button', { name: 'Skip set 3 today' }).click();
  await expect(sets.getByText('Skipped today')).toHaveCount(2);

  // The squat's extra set changed it, so Finish offers a max reset first (#1580). Not now leaves it.
  await page.getByRole('button', { name: 'Finish workout' }).first().click();
  const reset = page.getByRole('dialog', { name: 'Reset training maxes?' });
  await expect(reset.getByRole('listitem', { name: 'Squat' })).toBeVisible();
  await reset.getByRole('button', { name: 'Not now' }).click();
  await expect(page).toHaveURL(/\/macrocycle\/1$/);
});

test('the sets stay where they first appear while the browser’s own reads run (#2484)', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  let release: () => void = () => undefined;
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route('**/lifts/modifications/by-lift*', async (route) => {
    await held;
    await route.continue();
  });
  await page.goto('/macrocycle/1/workout/1');
  const log = page.getByRole('button', { name: 'Log set 1' });
  await expect(log).toBeVisible();
  const before = await log.boundingBox();

  const answered = page.waitForResponse(/\/lifts\/modifications\/by-lift/);
  release();
  await answered;
  await expect(page.getByRole('button', { name: 'Add modification' })).toBeVisible();

  expect(await log.boundingBox()).toEqual(before);
});

test('a modification added just before leaving the page is still on after Back (#2484)', async ({ page }) => {
  await page.goto('/macrocycle/1/workout/1');
  // The first click after the load: on a loaded runner it can land before hydration and be lost,
  // leaving the button focused with no field open (#3039).
  const field = page.getByRole('textbox', { name: /modification/i });
  await clickOnceHydrated(page.getByRole('button', { name: 'Add modification' }), field);
  await field.fill('Slow lowering');
  await page.keyboard.press('Enter');
  const toggle = page.getByRole('button', { name: 'Slow lowering', exact: true });
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');

  await page.getByRole('link', { name: /^Change the how-to link for/ }).click();
  await expect(page).toHaveURL(/manage-lifts\/edit/);
  await page.goBack();

  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  const posted = page.waitForRequest((req) => req.method() === 'POST' && req.url().endsWith('/lift-records'));
  await page.getByRole('button', { name: 'Log set 1' }).click();
  expect((await posted).postDataJSON().modifications).toHaveLength(1);
});

test('keyboard focus stays in the set’s row through log, edit and save (#2483)', async ({ page }) => {
  await page.goto('/macrocycle/1/workout/1');
  const edit = page.getByRole('button', { name: 'Edit set 1' });
  await page.getByRole('button', { name: 'Log set 1' }).press('Enter');
  await expect(edit).toBeFocused();
  await edit.press('Enter');
  await expect(page.getByRole('spinbutton', { name: 'Set 1 weight in lbs' })).toBeFocused();
  await page.getByRole('button', { name: 'Save set 1' }).press('Enter');
  await expect(edit).toBeFocused();

  // A browser drops focus from a button disabled while the set saves, which jsdom doesn't.
  // A refusal: a dropped connection would keep the set to send later instead (#2878).
  await page.route('**/lift-records', (route) => route.fulfill({ status: 400, json: { message: 'Bad request' } }));
  const log = page.getByRole('button', { name: 'Log set 2' });
  await log.press('Enter');
  await expect(page.getByText(/^Failed to log set/)).toBeVisible();
  await expect(log).toBeFocused();
});

test('saving an edit marks the set without moving the ones below it (#2485)', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto('/macrocycle/1/workout/1');
  await page.getByRole('button', { name: 'Log set 1' }).click();
  const edit = page.getByRole('button', { name: 'Edit set 1' });
  await expect(edit).toBeVisible();
  const next = page.getByRole('button', { name: 'Log set 2' });
  // From the top of the list, so a scroll doesn't count as a move.
  const list = page.getByRole('listitem').filter({ has: edit });
  const gap = async () => ((await next.boundingBox())?.y ?? 0) - ((await list.boundingBox())?.y ?? 0);
  const before = await gap();

  await edit.click();
  await page.getByRole('button', { name: 'Save set 1' }).click();

  const mark = list.getByText('Saved', { exact: true });
  await expect(mark).toBeVisible();
  expect(await gap()).toBe(before);
});

for (const [what, reset, names] of [
  ['each lift', '', ['Squat', 'Deadlift']],
  ['a superset', '?withRowGroup=true', ['Superset A']],
] as const) {
  test(`on a phone, the bottom bar names ${what} once its heading has scrolled away (#2504)`, async ({ page, request }) => {
    await request.get(`${MOCK_API}/__reset${reset}`);
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto('/macrocycle/1/workout/1');
    for (const [i, name] of names.entries()) {
      if (i > 0) await page.getByRole('button', { name: `Next: ${name}` }).click();
      await page.getByRole('button', { name: /^Log / }).first().evaluate((el) => el.scrollIntoView({ block: 'center' }));
      await expect(page.getByRole('heading', { name, exact: true })).not.toBeInViewport();
      await expect(page.locator('main footer').getByText(name, { exact: true })).toBeInViewport();
    }
  });
}
