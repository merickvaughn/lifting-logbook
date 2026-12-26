import { test, expect, clickOnceHydrated, type Page } from './fixtures';

// Mock API base. Host pinned to 127.0.0.1 (not localhost): IPv4-only dev servers + Windows
// localhost -> ::1 (#741). The PORT is injected per-run by playwright.config.ts so concurrent
// worktree runs don't collide (#746); the literal is a fallback for a bare `playwright test`.
const MOCK_API = process.env.PLAYWRIGHT_MOCK_API_URL ?? 'http://127.0.0.1:3004';

// The logger's + Group and group card (#1744). Workout 1 plans squat and deadlift on Day 1
// (offset 0). Under withGroups the mock keeps the sets logged in them, with their `setGroup`, and
// applies program-day groups and `ungroup` overrides to the workout, as the API does.

test.beforeEach(async ({ request }) => {
  await request.get(`${MOCK_API}/__reset?withGroups=true`);
});

/** Opens + Group's New group with squat and deadlift chosen. */
async function chooseSquatAndDeadlift(page: Page) {
  await page.getByRole('button', { name: '+ Group' }).click();
  await page.getByRole('button', { name: 'New group' }).click();
  const form = page.getByRole('region', { name: 'New group' });
  await form.getByRole('checkbox', { name: 'Squat', exact: true }).check();
  await form.getByRole('checkbox', { name: 'Deadlift', exact: true }).check();
  return form;
}

/**
 * Logs set 1 of `lift` on the group's card, and checks it was sent with the group's letter. The
 * logger shows `deadlift`, a catalog id, as its name `Deadlift`.
 */
async function logFirstSet(page: Page, lift: string, name: string) {
  const card = page.getByRole('region', { name: 'Superset A' });
  const row = card.getByRole('listitem').filter({ hasText: `${name}, set 1` });
  const posted = page.waitForRequest(
    (req) => req.method() === 'POST' && req.url().endsWith('/lift-records') && req.postDataJSON()?.lift === lift,
  );
  await row.getByLabel(`${name} set 1 weight in lbs`).fill('250');
  await row.getByRole('button', { name: 'Log' }).click();
  expect((await posted).postDataJSON()).toMatchObject({ lift, setNum: 1, setGroup: 'A' });
  await expect(row.getByText('✓')).toBeVisible();
}

test('pairs two lifts for this workout, keeps them paired through a reload once their sets are logged, and ungroups them', async ({
  page,
}) => {
  await page.goto('/macrocycle/1/workout/1');
  const form = await chooseSquatAndDeadlift(page);
  await form.getByRole('button', { name: 'Group' }).click();

  const card = page.getByRole('region', { name: 'Superset A' });
  await expect(card.getByRole('heading', { level: 2, name: 'Superset A' })).toBeFocused();
  await expect(card.getByText('Each lift at its own weight. Moves your training maxes as usual.')).toBeVisible();
  await expect(card.getByRole('region', { name: 'Superset A round 1' }).getByText(/set 1$/)).toHaveText([
    'Squat, set 1',
    'Deadlift, set 1',
  ]);

  await logFirstSet(page, 'Squat', 'Squat');
  await logFirstSet(page, 'deadlift', 'Deadlift');

  // The device's pairing is gone, as on another device: the sets' letter groups the lifts again.
  await page.evaluate(() => window.localStorage.clear());
  await page.reload();
  const reloaded = page.getByRole('region', { name: 'Superset A' });
  await expect(reloaded.getByRole('listitem').filter({ hasText: 'Squat, set 1' }).getByText('✓')).toBeVisible();

  const cleared = page.waitForRequest(
    (req) => req.method() === 'PATCH' && req.url().includes('/lift-records/') && req.postDataJSON()?.setGroup === null,
  );
  // The first click after the reload: it is lost if it lands before the page hydrates.
  await clickOnceHydrated(
    reloaded.getByRole('button', { name: 'Ungroup Superset A' }),
    page.getByRole('heading', { level: 2, name: 'Squat' }),
  );
  await cleared;
  await expect(page.getByRole('heading', { level: 2, name: 'Squat' })).toBeFocused();
  await expect(page.getByRole('region', { name: 'Superset A' })).toHaveCount(0);

  await page.reload();
  await expect(page.getByRole('heading', { level: 2, name: 'Squat' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Superset A' })).toHaveCount(0);
});

test('pairs two lifts for every Day 1, then ungroups them for one workout and for every Day 1', async ({ page }) => {
  await page.goto('/macrocycle/1/workout/1');
  const form = await chooseSquatAndDeadlift(page);
  await form.getByRole('radio', { name: 'Every Day 1 of this program' }).check();
  const created = page.waitForRequest((req) => req.method() === 'POST' && req.url().endsWith('/day-groups'));
  await form.getByRole('button', { name: 'Group' }).click();
  expect((await created).postDataJSON()).toEqual({ offset: 0, lifts: [{ lift: 'Squat' }, { lift: 'deadlift' }] });

  const card = page.getByRole('region', { name: 'Superset A' });
  await expect(card.getByText('Paired for every Day 1 of this program.')).toBeVisible();

  // For this workout only: the group stays on the program's other Day 1 workouts.
  await card.getByRole('button', { name: 'Ungroup Superset A' }).click();
  const question = page.getByRole('group', { name: 'Ungroup Superset A for this workout only, or for every Day 1?' });
  const override = page.waitForRequest((req) => req.method() === 'POST' && req.url().endsWith('/lift-overrides'));
  await question.getByRole('button', { name: 'This workout only' }).click();
  expect((await override).postDataJSON()).toMatchObject({ action: 'ungroup' });
  await expect(page.getByRole('region', { name: 'Superset A' })).toHaveCount(0);

  await page.goto('/macrocycle/1/workout/2');
  const other = page.getByRole('region', { name: 'Superset A' });
  await other.getByRole('button', { name: 'Ungroup Superset A' }).click();
  const deleted = page.waitForRequest((req) => req.method() === 'DELETE' && req.url().includes('/day-groups/'));
  await page.getByRole('button', { name: 'Every Day 1' }).click();
  await deleted;
  await expect(page.getByRole('region', { name: 'Superset A' })).toHaveCount(0);
});

test("splits a program row's superset for one workout, and the other workouts keep it (#1846)", async ({ page, request }) => {
  await request.get(`${MOCK_API}/__reset?withRowGroup=true`);
  await page.goto('/macrocycle/1/workout/1');
  const card = page.getByRole('region', { name: 'Superset A' });
  await expect(card.getByText('Ungroup splits them for this workout only; your other workouts keep them paired.', { exact: false })).toBeVisible();

  const override = page.waitForRequest((req) => req.method() === 'POST' && req.url().endsWith('/lift-overrides'));
  // The first click after the load can land before hydration and be lost (#3041). The button is
  // disabled while the ungroup is written, so a retry doesn't send it twice.
  const ungrouped = page.getByText('Ungrouped Superset A for this workout only.');
  await clickOnceHydrated(card.getByRole('button', { name: 'Ungroup Superset A' }), ungrouped);
  expect((await override).postDataJSON()).toEqual({ action: 'ungroup', lift: 'row-group:A' });
  await expect(page.getByRole('region', { name: 'Superset A' })).toHaveCount(0);

  await page.reload();
  await expect(page.getByRole('heading', { level: 2, name: 'Squat' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Superset A' })).toHaveCount(0);

  await page.goto('/macrocycle/1/workout/2');
  await expect(page.getByRole('region', { name: 'Superset A', exact: true })).toBeVisible();
});

test('offers + Group, not + Complex, and makes a complex of lifts at one weight', async ({ page }) => {
  await page.goto('/macrocycle/1/workout/1');
  await expect(page.getByRole('button', { name: '+ Complex' })).toHaveCount(0);
  const form = await chooseSquatAndDeadlift(page);
  await form.getByRole('checkbox', { name: 'One bar, one weight for every lift?' }).check();
  const saved = page.waitForRequest((req) => req.method() === 'POST' && req.url().endsWith('/lifts/complexes'));
  const added = page.waitForRequest((req) => req.method() === 'POST' && req.url().endsWith('/lift-overrides'));
  await form.getByRole('button', { name: 'Add complex' }).click();

  expect((await saved).postDataJSON()).toMatchObject({
    name: 'Squat and Deadlift',
    components: [
      { lift: 'Squat', reps: 5 },
      { lift: 'deadlift', reps: 5 },
    ],
  });
  expect((await added).postDataJSON()).toMatchObject({ action: 'add', lift: expect.stringMatching(/^complex:/) });
  // The workout then plans the complex, so its card is on the page.
  await expect(page.getByLabel('Weight (lbs) for Squat and Deadlift')).toBeVisible();
});
