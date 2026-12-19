import { test, expect } from './fixtures';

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
  await page.getByRole('button', { name: 'Go to squat' }).click();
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

test('adds a set, logs it held, drops the sets left and finishes', async ({ page }) => {
  await page.goto('/macrocycle/1/workout/1');

  // Squat: its three planned sets, then one more.
  await page.getByRole('button', { name: 'Go to squat' }).click();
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
    if (setNum === 4) expect(body).toMatchObject({ lift: 'squat', setNum: 4, holdsMax: true });
    else expect(body).not.toHaveProperty('holdsMax');
  }
  await expect(log).toHaveCount(0);

  // Deadlift: one set logged, the other two dropped for today.
  await page.getByRole('button', { name: 'Go to deadlift' }).click();
  await sets.getByLabel('Weight in lbs').first().fill('250');
  await sets.getByRole('button', { name: 'Log' }).first().click();
  await expect(sets.getByRole('button', { name: 'Log' })).toHaveCount(2);
  await expect(page.getByRole('button', { name: 'Finish workout' })).toHaveCount(0);

  await sets.getByRole('button', { name: 'Drop set 2' }).click();
  await sets.getByRole('button', { name: 'Drop set 3' }).click();
  await expect(sets.getByText('Dropped today')).toHaveCount(2);

  // The squat's extra set changed it, so Finish offers a max reset first (#1580). Not now leaves it.
  await page.getByRole('button', { name: 'Finish workout' }).first().click();
  const reset = page.getByRole('dialog', { name: 'Reset training maxes?' });
  await expect(reset.getByRole('listitem', { name: 'squat' })).toBeVisible();
  await reset.getByRole('button', { name: 'Not now' }).click();
  await expect(page).toHaveURL(/\/macrocycle\/1$/);
});
