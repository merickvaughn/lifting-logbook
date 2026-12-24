import { test, expect, type Locator, type Page } from './fixtures';
import { PICKER_LIFT_NAMES } from '@lifting-logbook/core';

// Non-cycle workouts (#1184): training outside any program.

// Mock API base. Host pinned to 127.0.0.1 (not localhost): IPv4-only dev servers + Windows
// localhost -> ::1 (#741). The PORT is injected per-run by playwright.config.ts (#746).
const MOCK_API = process.env.PLAYWRIGHT_MOCK_API_URL ?? 'http://127.0.0.1:3004';

// What the Lift field says about a name that is no catalog or custom lift (#2199).
const NEW_LIFT = 'New lift: not in the catalog or your custom lifts, so the name you typed will be used.';

// Next dev compiles a route on its first visit, which on Windows can exceed the default
// timeouts (#698).
test.beforeAll(async ({ browser }, testInfo) => {
  test.setTimeout(300_000);
  const page = await browser.newPage({ baseURL: testInfo.project.use.baseURL });
  await page.request.get(`${MOCK_API}/__reset?withNonCycleWorkout=true`);
  for (const [route, heading] of [
    ['/non-cycle/new', 'New non-cycle workout'],
    ['/non-cycle/1', 'Non-cycle workout 1'],
    ['/history', 'Lift History'],
  ]) {
    await page.goto(route, { timeout: 90_000 });
    await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible({ timeout: 90_000 });
  }
  await page.close();
});

test.beforeEach(async ({ request }) => {
  await request.get(`${MOCK_API}/__reset`);
});

const main = (page: Page) => page.getByRole('main');

async function expectNoHorizontalScroll(page: Page) {
  const { scrollWidth, clientWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(scrollWidth).toBeLessThanOrEqual(clientWidth);
}

/** Presses Tab until `target` has focus, as a keyboard user would. */
async function tabTo(page: Page, target: ReturnType<Page['locator']>) {
  for (let i = 0; i < 40; i++) {
    if (await target.evaluate((el) => el === document.activeElement)) return;
    await page.keyboard.press('Tab');
  }
  throw new Error('Tab never reached the element');
}

test('records a set with no plan, and History lists it', async ({ page }) => {
  await page.goto('/history');
  await page.getByRole('link', { name: 'Record a non-cycle workout' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'New non-cycle workout' })).toBeVisible();

  // The date's default, and that the first set fixes it (#2183).
  await expect(main(page).getByLabel('Date')).toHaveAccessibleDescription('Today by default. Locked once a set is saved.');
  await main(page).getByLabel('Lift').fill('Squat');
  // The active program's max for the lift, from the mock's 300 lb squat, said to be the program's (#2183).
  await expect(main(page).getByText('Your program’s training max: 300 lbs.')).toBeVisible();
  // What the stage buttons add, and whose set they add to (#2183).
  await expect(
    main(page).getByText(
      'Add a drop or a rest-pause to the set you’re logging: a drop is more reps at a lighter weight, a rest-pause more reps at the same weight after a short rest. A set takes drops or rest-pauses, not both. For a saved set, use its Edit.',
    ),
  ).toBeVisible();
  await expect(main(page).getByRole('button', { name: 'Add a drop to Squat, set 1' })).toBeVisible();
  await main(page).getByLabel('Weight (lbs)').fill('245');
  await main(page).getByLabel('Reps').fill('3');
  await main(page).getByRole('button', { name: 'Save set' }).click();

  await expect(page.getByRole('heading', { level: 1, name: 'Non-cycle workout 1' })).toBeVisible();
  await expect(page).toHaveURL(/\/non-cycle\/1$/);
  await expect(main(page).getByText('Squat set 1: 245 lbs × 3')).toBeVisible();
  // The heading's number and the per-lift set numbers are explained (#2183).
  await expect(
    main(page).getByText(
      'Non-cycle workouts are numbered in the order you start them, and each lift’s sets are numbered on their own, from 1.',
    ),
  ).toBeVisible();
  await expect(main(page).getByLabel('Date')).toHaveAccessibleDescription('Locked once the first set was saved.');

  await page.goto('/history');
  const row = page.getByRole('row').filter({ has: page.getByRole('link', { name: 'Non-cycle workout 1' }) });
  await expect(row).toContainText('245 lbs × 3');
  // No training max or percentage beside it.
  await expect(row.getByRole('cell').nth(3)).toHaveText('—');
  await expect(row.getByRole('cell').nth(4)).toHaveText('—');
});

test('deletes one logged set, and a reload shows the other (#1996)', async ({ page }) => {
  await page.goto('/non-cycle/new');
  await main(page).getByLabel('Lift').fill('Squat');
  await main(page).getByLabel('Weight (lbs)').fill('245');
  await main(page).getByLabel('Reps').fill('3');
  await main(page).getByRole('button', { name: 'Save set' }).click();
  await expect(page).toHaveURL(/\/non-cycle\/1$/);
  await main(page).getByLabel('Reps').fill('2');
  await main(page).getByRole('button', { name: 'Save set' }).click();
  await expect(main(page).getByText('Squat set 2: 245 lbs × 2')).toBeVisible();

  await main(page).getByRole('button', { name: 'Edit Squat set 1' }).click();
  page.once('dialog', (dialog) => void dialog.accept());
  await main(page).getByRole('button', { name: 'Delete Squat set 1' }).click();
  await expect(main(page).getByText('Squat set 1: 245 lbs × 3')).toBeHidden();

  await page.reload();
  await expect(page.getByRole('heading', { level: 1, name: 'Non-cycle workout 1' })).toBeVisible();
  await expect(main(page).getByText('Squat set 2: 245 lbs × 2')).toBeVisible();
  await expect(main(page).getByText(/Squat set 1:/)).toHaveCount(0);
});

test('shows the workout, not an empty new one, on going back to it', async ({ page }) => {
  await page.goto('/non-cycle/new');
  await main(page).getByLabel('Lift').fill('Squat');
  await main(page).getByLabel('Weight (lbs)').fill('245');
  await main(page).getByLabel('Reps').fill('3');
  await main(page).getByRole('button', { name: 'Save set' }).click();
  await expect(page).toHaveURL(/\/non-cycle\/1$/);

  await page.getByRole('navigation', { name: 'Primary' }).getByRole('link', { name: 'History' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Lift History' })).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/\/non-cycle\/1$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Non-cycle workout 1' })).toBeVisible();
  await expect(main(page).getByText('Squat set 1: 245 lbs × 3')).toBeVisible();
});

// Next.js serves Back from its cache of each page, so a set added to a workout opened at its number
// came back missing until the page refreshed after the save (#1773).
test('shows a set added to an opened workout on going back to it', async ({ page, request }) => {
  await request.get(`${MOCK_API}/__reset?withNonCycleWorkout=true`);
  await page.goto('/non-cycle/1');
  await expect(main(page).getByText('Squat set 3: 225 lbs × 5')).toBeVisible();
  await main(page).getByLabel('Weight (lbs)').fill('235');
  await main(page).getByLabel('Reps').fill('3');
  await main(page).getByRole('button', { name: 'Save set' }).click();
  await expect(main(page).getByText('Squat set 4: 235 lbs × 3')).toBeVisible();

  await page.getByRole('navigation', { name: 'Primary' }).getByRole('link', { name: 'History' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Lift History' })).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/\/non-cycle\/1$/);
  await expect(main(page).getByText('Squat set 4: 235 lbs × 3')).toBeVisible();
});

test('records and edits a set by keyboard alone', async ({ page }) => {
  await page.goto('/non-cycle/new');
  const lift = main(page).getByLabel('Lift');
  await expect(main(page).getByLabel('Date')).not.toHaveValue('');

  await tabTo(page, lift);
  // The lift's name, as the API lists it; the mock served catalog ids before #2328.
  await page.keyboard.type('Bench Press');
  await page.keyboard.press('Tab');
  // The lift's how-to video link sits under the field once it names a lift (#2292): one stop.
  await expect(main(page).getByRole('link', { name: /^How to: Bench Press, / })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(main(page).getByLabel('Weight (lbs)')).toBeFocused();
  await page.keyboard.type('185');
  await page.keyboard.press('Tab');
  await page.keyboard.type('5');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { level: 1, name: 'Non-cycle workout 1' })).toBeVisible();

  await tabTo(page, main(page).getByRole('button', { name: 'Edit Bench Press set 1' }));
  await page.keyboard.press('Enter');
  const reps = main(page).getByRole('listitem').getByLabel('Reps');
  await tabTo(page, reps);
  await page.keyboard.press('Control+A');
  await page.keyboard.type('6');
  await page.keyboard.press('Enter');
  await expect(main(page).getByText('Bench Press set 1: 185 lbs × 6')).toBeVisible();
});

// An id or alias counted as a lift only once the field was left, so the link came after Tab had passed it (#2381).
for (const typed of ['RDL', 'bench-press']) {
  test(`Tab from Lift reaches the how-to link of a lift typed as "${typed}" (#2381)`, async ({ page }) => {
    await page.goto('/non-cycle/new');
    await expect(main(page).getByLabel('Date')).not.toHaveValue('');
    await main(page).getByRole('combobox', { name: 'Lift' }).focus();
    await page.keyboard.type(typed);
    // The link names the lift as the field does.
    const howTo = main(page).getByRole('link', { name: `How to: ${typed}, ` });
    await expect(howTo).toBeVisible();
    await page.keyboard.press('Tab');
    await expect(howTo).toBeFocused();
  });
}

test('a picked suggestion reads and fills in as the lift’s name, not its catalog id (#2328)', async ({ page }) => {
  await page.goto('/non-cycle/new');
  const lift = main(page).getByRole('combobox', { name: 'Lift' });
  await lift.fill('bench');
  const option = main(page).getByRole('option', { name: 'Bench Press', exact: true });
  await expect(option).toHaveText('Bench Press');
  await option.click();
  await expect(lift).toHaveValue('Bench Press');
});

test('fits a phone screen with no horizontal scroll', async ({ page, request }) => {
  await request.get(`${MOCK_API}/__reset?withNonCycleWorkout=true`);
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto('/non-cycle/1');
  await expect(main(page).getByText('Squat set 3: 225 lbs × 5')).toBeVisible();
  await expectNoHorizontalScroll(page);

  await main(page).getByRole('button', { name: 'Edit Squat set 1' }).click();
  await expect(main(page).getByRole('listitem').getByLabel('Reps')).toBeVisible();
  await expectNoHorizontalScroll(page);

  await page.goto('/non-cycle/new');
  await expect(main(page).getByLabel('Lift')).toBeVisible();
  await expectNoHorizontalScroll(page);
});

// A drop set's text is long enough that its Edit button shrank and broke its label in two (#2395).
for (const width of [375, 320]) {
  // spec: quality-20
  test(`at ${width} px wide a long set's Edit button keeps its label on one line (#2395)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 812 });
    await page.goto('/non-cycle/new');
    const form = main(page).getByRole('form', { name: 'Log a set' });
    await form.getByLabel('Lift').fill('Bench Press');
    await form.getByLabel('Weight (lbs)').fill('185');
    await form.getByLabel('Reps', { exact: true }).fill('5');
    await form.getByRole('button', { name: 'Save set' }).click();
    await expect(main(page).getByText('Bench Press set 1: 185 lbs × 5')).toBeVisible();
    // The save clears Reps last; reps typed before then would be cleared with it.
    await expect(form.getByLabel('Reps', { exact: true })).toHaveValue('');

    await form.getByLabel('Reps', { exact: true }).fill('5');
    await form.getByRole('button', { name: /^Add a drop/ }).click();
    await form.getByLabel(/drop 1 weight in lbs$/).fill('135');
    await form.getByLabel(/drop 1 reps$/).fill('8');
    await form.getByRole('button', { name: 'Save set' }).click();
    const text = main(page).getByText(/^Bench Press set 2: 185 lbs × 5, then 135 lbs × 8/);
    await expect(text).toBeVisible();

    const short = await box(main(page).getByRole('button', { name: 'Edit Bench Press set 1' }));
    const long = await box(main(page).getByRole('button', { name: 'Edit Bench Press set 2' }));
    expect(long.height).toBe(short.height);
    expect(long.width).toBe(short.width);
    // The set's text wraps instead: it is taller than one line of it.
    const lineHeight = await text.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
    expect((await box(text)).height).toBeGreaterThan(lineHeight * 2);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });
}

// Chromium steps a focused number field when the wheel turns over it, so scrolling down after a
// save changed Reps (#2394). One test per kind of field on the page.
test.describe('the mouse wheel scrolls the page, not a focused number field (#2394)', () => {
  const setForm = (page: Page) => main(page).getByRole('form', { name: 'Log a set' });
  const FIELDS: { name: string; value: string; open: (page: Page) => Promise<Locator> }[] = [
    { name: 'Reps', value: '', open: async (page) => setForm(page).getByLabel('Reps', { exact: true }) },
    { name: 'Weight', value: '185', open: async (page) => setForm(page).getByLabel('Weight (lbs)') },
    {
      name: 'a stage’s reps',
      value: '8',
      open: async (page) => {
        await setForm(page).getByRole('button', { name: /^Add a drop/ }).click();
        return setForm(page).getByLabel(/drop 1 reps$/);
      },
    },
    {
      name: 'a saved set’s reps',
      value: '5',
      open: async (page) => {
        await main(page).getByRole('button', { name: 'Edit Squat set 1' }).click();
        return main(page).getByRole('listitem').getByLabel('Reps');
      },
    },
  ];

  test.beforeEach(async ({ page, request }) => {
    await request.get(`${MOCK_API}/__reset?withNonCycleWorkout=true`);
    // Short enough that the page scrolls.
    await page.setViewportSize({ width: 1280, height: 500 });
    await page.goto('/non-cycle/1');
    // The guard listens once the page has hydrated, which the Lift list opening shows.
    const lift = setForm(page).getByRole('combobox', { name: 'Lift' });
    await expect(async () => {
      await lift.fill('');
      await lift.press('ArrowDown');
      await expect(lift).toHaveAttribute('aria-expanded', 'true', { timeout: 500 });
    }).toPass();
    await lift.fill('Squat');
  });

  for (const { name, value, open } of FIELDS) {
    test(`over ${name}, and the arrow keys still step it`, async ({ page }) => {
      const field = await open(page);
      await field.fill(value);
      // Away from the page's ends, so it can scroll either way.
      await field.evaluate((el) => el.scrollIntoView({ block: 'center' }));
      const spot = await box(field);
      await page.mouse.move(spot.x + spot.width / 2, spot.y + spot.height / 2);
      await expect(field).toBeFocused();

      const scrollY = () => page.evaluate(() => window.scrollY);
      const before = await scrollY();
      // A short turn, as a trackpad makes: a longer one carries the field out from under the pointer
      // before Chromium steps it. Up, as that adds to the field and each of these can be added to.
      await field.evaluate((el) =>
        el.addEventListener('wheel', () => setTimeout(() => el.setAttribute('data-turned', ''), 50), { passive: true }),
      );
      await page.mouse.wheel(0, -10);
      await expect.poll(scrollY).toBeLessThan(before);
      // The field has had the event, and the browser's response to it is over.
      await expect(field).toHaveAttribute('data-turned');
      await expect(field).toHaveValue(value);
      await expect(field).toBeFocused();

      await page.keyboard.press('ArrowUp');
      await expect(field).toHaveValue(String(Number(value) + 1));
    });
  }
});

test('logs a complex at its own max, tags its sets with the complex and round, and times its rounds (#1571)', async ({
  page,
  request,
}) => {
  await request.get(`${MOCK_API}/__reset?withComplex=true`);
  // The mock's Bear, given a max of its own and interval timing.
  await request.patch(`${MOCK_API}/v1/lifts/complexes/complex-bear`, {
    data: { trainingMax: 67.5, interval: { workSeconds: 60, restSeconds: 30, rounds: 10 } },
  });
  await page.goto('/non-cycle/new');
  // The date fills in once the page has hydrated; a choice made before then is lost.
  await expect(main(page).getByLabel('Date')).not.toHaveValue('');

  await main(page).getByRole('button', { name: '+ Group' }).click();
  await main(page).getByRole('list', { name: 'Saved complexes' }).getByRole('button', { name: 'Bear' }).click();
  const card = main(page).getByRole('region', { name: 'Bear' });
  await expect(card.getByLabel('Weight (lbs) for Bear')).toHaveValue('67.5');
  await expect(card.getByText('Intervals: 60 s work, 30 s rest, up to 10 rounds')).toBeVisible();

  await card.getByRole('button', { name: 'Add a round of Bear' }).click();
  await card.getByRole('button', { name: 'Save Bear rounds' }).click();
  await expect(card.getByText(/Round 1: deadlift × 1, Squat × 2 at 67\.5 lbs/)).toBeVisible();
  // The first set started the workout.
  await expect(page).toHaveURL(/\/non-cycle\/1$/);
  const records = (await (await request.get(`${MOCK_API}/v1/non-cycle-workouts`)).json()) as {
    lift: string;
    setNum: number;
    complex?: string;
    complexRound?: number;
  }[];
  expect(records.map((r) => [r.lift, r.setNum, r.complex, r.complexRound]).sort()).toEqual([
    ['Squat', 2, 'Bear', 1],
    ['deadlift', 1, 'Bear', 1],
  ]);

  await card.getByRole('button', { name: '▶ Time the rounds' }).click();
  await expect(page.getByRole('button', { name: 'Expand timer' })).toBeVisible();
  await expect(page.getByRole('timer').first()).toBeVisible();
});

test('Finish workout offers to raise the program’s max, and Yes writes it and holds the set (#1719)', async ({
  page,
  request,
}) => {
  await page.goto('/non-cycle/new');
  // The date fills in once the page has hydrated; a set saved before then has none.
  await expect(main(page).getByLabel('Date')).not.toHaveValue('');
  await main(page).getByLabel('Lift').fill('Squat');
  await main(page).getByLabel('Weight (lbs)').fill('315');
  await main(page).getByLabel('Reps').fill('5');
  await main(page).getByRole('button', { name: 'Save set' }).click();
  await expect(main(page).getByText('Squat set 1: 315 lbs × 5')).toBeVisible();

  await main(page).getByRole('button', { name: 'Finish workout' }).click();
  // The mock's 5-3-1 plans squat at 5 reps, 5 lb steps, from a 300 lb max: 315 × 5 hits the target.
  const dialog = page.getByRole('dialog', { name: 'Reset training maxes?' });
  await expect(dialog.getByRole('listitem', { name: 'Squat' })).toContainText('300 lbs → 320 lbs');
  await dialog.getByRole('button', { name: 'Yes, set 320 lbs' }).click();
  await expect(page).toHaveURL(/\/history$/);

  const maxes = (await (await request.get(`${MOCK_API}/v1/programs/5-3-1/training-maxes`)).json()) as {
    lift: string;
    weight: number;
  }[];
  expect(maxes.find((m) => m.lift === 'Squat')?.weight).toBe(320);
  const records = (await (await request.get(`${MOCK_API}/v1/non-cycle-workouts`)).json()) as { holdsMax?: boolean }[];
  expect(records.map((r) => r.holdsMax)).toEqual([true]);
});

// No leaves the max at 300 lb, so only the answered set keeps a second Finish from asking again.
test('a finished workout opened again says it stays open, and finishing again asks nothing answered (#2278)', async ({
  page,
}) => {
  await page.goto('/non-cycle/new');
  await expect(main(page).getByLabel('Date')).not.toHaveValue('');
  await main(page).getByLabel('Lift').fill('Squat');
  await main(page).getByLabel('Weight (lbs)').fill('315');
  await main(page).getByLabel('Reps').fill('5');
  await main(page).getByRole('button', { name: 'Save set' }).click();
  await expect(main(page).getByText('Squat set 1: 315 lbs × 5')).toBeVisible();
  await expect(main(page).getByText(/Finishing doesn’t close a workout/)).toHaveCount(0);

  await main(page).getByRole('button', { name: 'Finish workout' }).click();
  const dialog = page.getByRole('dialog', { name: 'Reset training maxes?' });
  await dialog.getByRole('button', { name: /^No\b/ }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Lift History' })).toBeVisible();

  await page.getByRole('link', { name: 'Non-cycle workout 1' }).first().click();
  await expect(page).toHaveURL(/\/non-cycle\/1$/);
  await expect(
    main(page).getByText('Finishing doesn’t close a workout: you can still add sets and finish it again.'),
  ).toBeVisible();

  await main(page).getByRole('button', { name: 'Finish workout' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Lift History' })).toBeVisible();
  await expect(dialog).toHaveCount(0);
});

// With no max to reset, Finish goes straight to History, as it does after the dialog (#2127).
test('Finish workout goes to History when no max needs resetting (#2127)', async ({ page }) => {
  await page.goto('/non-cycle/new');
  await expect(main(page).getByLabel('Date')).not.toHaveValue('');
  await main(page).getByLabel('Lift').fill('Bench Press');
  // Under the mock's 200 lb bench max, so no reset is offered.
  await main(page).getByLabel('Weight (lbs)').fill('185');
  await main(page).getByLabel('Reps').fill('5');
  await main(page).getByRole('button', { name: 'Save set' }).click();
  await expect(page).toHaveURL(/\/non-cycle\/1$/);

  await main(page).getByRole('button', { name: 'Finish workout' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Lift History' })).toBeVisible();
  await expect(page.getByRole('dialog', { name: 'Reset training maxes?' })).toHaveCount(0);
  // History is read fresh without a refresh: it lists the workout just finished.
  await expect(page.getByRole('link', { name: 'Non-cycle workout 1' }).first()).toBeVisible();
  // It says so (#2198), and the flag that told it to is taken off the URL.
  await expect(page.getByRole('status').filter({ hasText: 'Non-cycle workout 1 finished.' })).toBeVisible();
  await expect(page).toHaveURL(/\/history$/);
  // Going to the workout and Back doesn't say it again.
  await page.getByRole('link', { name: 'Non-cycle workout 1' }).first().click();
  await expect(page).toHaveURL(/\/non-cycle\/1$/);
  await page.goBack();
  await expect(page.getByRole('heading', { level: 1, name: 'Lift History' })).toBeVisible();
  await expect(page.getByText('Non-cycle workout 1 finished.')).toHaveCount(0);
});

// #2198: a keyboard Finish lands on the message, not on <body> at the top of the page.
test('a keyboard Finish workout says it finished on History and puts focus on that message (#2198)', async ({ page }) => {
  await page.goto('/non-cycle/new');
  await expect(main(page).getByLabel('Date')).not.toHaveValue('');
  await main(page).getByLabel('Lift').fill('Bench Press');
  await main(page).getByLabel('Weight (lbs)').fill('185');
  await main(page).getByLabel('Reps').fill('5');
  await main(page).getByRole('button', { name: 'Save set' }).click();
  await expect(page).toHaveURL(/\/non-cycle\/1$/);

  await tabTo(page, main(page).getByRole('button', { name: 'Finish workout' }));
  await page.keyboard.press('Enter');

  const status = page.getByRole('status').filter({ hasText: 'Non-cycle workout 1 finished.' });
  await expect(status).toBeVisible();
  await expect(status).toBeFocused();
  expect(await page.evaluate(() => document.activeElement?.tagName)).not.toBe('BODY');
  await expect(page).toHaveURL(/\/history$/);
  // A reload doesn't say it again.
  await page.reload();
  await expect(page.getByRole('heading', { level: 1, name: 'Lift History' })).toBeVisible();
  await expect(page.getByText('Non-cycle workout 1 finished.')).toHaveCount(0);
});

test('deletes a workout and returns to History', async ({ page, request }) => {
  await request.get(`${MOCK_API}/__reset?withNonCycleWorkout=true`);
  await page.goto('/non-cycle/1');
  page.once('dialog', (dialog) => void dialog.accept());
  await main(page).getByRole('button', { name: 'Delete workout' }).click();
  await expect(page).toHaveURL(/\/history$/);
  await expect(page.getByRole('link', { name: 'Non-cycle workout 1' })).toHaveCount(0);
});

test('moves a workout into an empty workout of the current macrocycle and opens its logger (#2790)', async ({ page, request }) => {
  await request.get(`${MOCK_API}/__reset?withNonCycleWorkout=true`);
  await page.goto('/non-cycle/1');
  const section = main(page).getByRole('region', { name: 'Add to your macrocycle' });
  const workout = section.getByRole('combobox', { name: 'Workout' });
  // A choice made before React hydrates the select changes the page but not React's state, which
  // keeps the suggested workout, so the move named workout 12 (#2924). Wait for its handler first.
  await expect
    .poll(() => workout.evaluate((el) => Object.keys(el).some((key) => key.startsWith('__reactProps'))))
    .toBe(true);
  await workout.selectOption('2');
  await expect(workout).toHaveValue('2');
  page.once('dialog', (dialog) => {
    expect(dialog.message()).toContain('3 sets into workout 2');
    void dialog.accept();
  });
  await section.getByRole('button', { name: 'Move to this workout' }).click();
  // The logger, which asks about training maxes as Finish workout does; the flag is then dropped.
  await expect(page).toHaveURL(/\/macrocycle\/\d+\/workout\/2$/);
  await expect(page.getByRole('status').filter({ hasText: 'Moved the logged' })).toHaveText(
    /^Moved the logged workout into workout 2 of macrocycle \d+\.$/,
  );
  // It is no longer a non-cycle workout.
  expect((await request.get(`${MOCK_API}/v1/non-cycle-workouts/1`)).status()).toBe(404);
});

test('moves a logged workout in from an empty workout’s page, naming where it was (#2790)', async ({ page, request }) => {
  await request.get(`${MOCK_API}/__reset?withNonCycleWorkout=true`);
  await page.goto('/macrocycle/1/workout/2/detail');
  await main(page).getByRole('button', { name: 'Use a workout you already logged' }).click();
  const logged = main(page).getByRole('combobox', { name: 'Logged workout' });
  await expect(logged.getByRole('option')).toHaveText(['Tue, Nov 10 · 3 sets · a non-cycle workout, in no macrocycle']);
  page.once('dialog', (dialog) => {
    expect(dialog.message()).toContain('That workout is a non-cycle workout, in no macrocycle now');
    void dialog.accept();
  });
  await main(page).getByRole('button', { name: 'Move into this workout' }).click();
  await expect(page).toHaveURL(/\/macrocycle\/\d+\/workout\/2$/);
  await expect(page.getByRole('status').filter({ hasText: 'Moved the logged' })).toHaveText(
    /^Moved the logged workout into workout 2 of macrocycle \d+\.$/,
  );
  expect((await request.get(`${MOCK_API}/v1/non-cycle-workouts/1`)).status()).toBe(404);
});

// The + Workout form offered only a few preset lifts, so Thruster and Clean and Press couldn't be
// picked (#2117). The mock serves core's PICKER_LIFT_NAMES, which the real API serves.
async function box(locator: Locator) {
  const found = await locator.boundingBox();
  if (!found) throw new Error('The element has no box on the page.');
  return found;
}

test.describe('the + Workout lift field offers every catalog lift (#2117)', () => {
  test.beforeEach(async ({ request }) => {
    const query = PICKER_LIFT_NAMES.map((name) => `lifts=${encodeURIComponent(name)}`).join('&');
    await request.get(`${MOCK_API}/__reset?${query}`);
  });

  test('lists every lift when the list is opened without typing', async ({ page }) => {
    await page.goto('/non-cycle/new');
    const lift = main(page).getByRole('combobox', { name: 'Lift' });
    await lift.click();
    await lift.press('ArrowDown');
    const options = main(page).getByRole('listbox', { name: 'Catalog matches' }).getByRole('option');
    // Alphabetical, so the list can be scanned (#2137).
    await expect(options).toHaveText([...PICKER_LIFT_NAMES].sort((x, y) => x.localeCompare(y, 'en', { sensitivity: 'base' })));
  });

  test('opens the list on a click, over the fields below rather than pushing them down', async ({ page }) => {
    await page.goto('/non-cycle/new');
    const weight = main(page).getByLabel('Weight (lbs)');
    const before = (await weight.boundingBox())?.y;
    await main(page).getByRole('combobox', { name: 'Lift' }).click();
    await expect(main(page).getByRole('listbox', { name: 'Catalog matches' })).toBeVisible();
    expect((await weight.boundingBox())?.y).toBe(before);
  });

  for (const [typed, name] of [
    ['thrust', 'Thruster'],
    // An alias match shows the spelling that matched (#2164).
    ['Barbell Thruster', 'Thruster (Barbell Thruster)'],
    ['clean and', 'Clean and Press'],
  ]) {
    test(`offers ${name} when "${typed}" is typed`, async ({ page }) => {
      await page.goto('/non-cycle/new');
      await main(page).getByRole('combobox', { name: 'Lift' }).fill(typed);
      await expect(main(page).getByRole('listbox', { name: 'Catalog matches' }).getByRole('option', { name, exact: true })).toBeVisible();
    });
  }

  test('at 1280 by 800 the open list shows at least 8 lifts at once (#2164)', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/non-cycle/new');
    await main(page).getByRole('combobox', { name: 'Lift' }).click();
    const list = main(page).getByRole('listbox', { name: 'Catalog matches' });
    const listBox = await box(list);
    const rowBox = await box(list.getByRole('option').first());
    expect(listBox.height / rowBox.height).toBeGreaterThanOrEqual(8);
    // The whole list is on screen, not cut off by the viewport's bottom edge.
    expect(listBox.y + listBox.height).toBeLessThanOrEqual(800);
  });

  test('at 375 by 812 the open list pushes Weight and Reps down rather than covering them (#2164)', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto('/non-cycle/new');
    await main(page).getByRole('combobox', { name: 'Lift' }).click();
    const listBox = await box(main(page).getByRole('listbox', { name: 'Catalog matches' }));
    // The list ends on screen, so the page needn't be scrolled past it.
    expect(listBox.y + listBox.height).toBeLessThanOrEqual(812);
    // Rows stay 48 px tall for a thumb.
    const rowBox = await box(main(page).getByRole('option').first());
    expect(rowBox.height).toBeGreaterThanOrEqual(48);
    for (const label of ['Weight (lbs)', 'Reps']) {
      const field = await box(main(page).getByLabel(label));
      expect(field.y).toBeGreaterThanOrEqual(listBox.y + listBox.height);
    }
  });

  test('at 1280 by 800 a name that matches no lift leaves the Weight field where it was (#2164)', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/non-cycle/new');
    const weight = main(page).getByLabel('Weight (lbs)');
    const before = (await weight.boundingBox())?.y;
    await main(page).getByRole('combobox', { name: 'Lift' }).fill('Zercher Squat');
    await expect(main(page).getByText(NEW_LIFT)).toBeVisible();
    expect((await weight.boundingBox())?.y).toBe(before);
  });

  // A short list or the no-match message covered the Weight and Reps labels but not their inputs,
  // so the boxes showed with half a label (#2192). Each label is now clear of the panel, or hidden
  // under it along with its input.
  for (const [typed, panel] of [
    ['RDL', 'listbox'],
    ['Zercher Squat', 'message'],
  ] as const) {
    test(`at 1280 by 800 with "${typed}" typed, Weight and Reps are clear of the panel or fully under it (#2192)`, async ({ page }) => {
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.goto('/non-cycle/new');
      await main(page).getByRole('combobox', { name: 'Lift' }).fill(typed);
      const shown =
        panel === 'listbox'
          ? main(page).getByRole('listbox', { name: 'Catalog matches' })
          : main(page).getByText(NEW_LIFT);
      await expect(shown).toBeVisible();
      const panelBox = await box(shown);
      const panelBottom = panelBox.y + panelBox.height;
      for (const name of ['Weight (lbs)', 'Reps']) {
        const label = await box(main(page).getByText(name, { exact: true }));
        const input = await box(main(page).getByLabel(name));
        const clear = panelBottom <= label.y;
        const covered = panelBox.y <= label.y && panelBottom >= input.y + input.height;
        expect(clear || covered, `${name}: panel ${panelBox.y}–${panelBottom}, label at ${label.y}, input ends at ${input.y + input.height}`).toBe(true);
      }
    });
  }

  test('at 1280 by 800 a click where Weight is, under a stretched panel, still reaches Weight (#2192)', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/non-cycle/new');
    const weight = main(page).getByLabel('Weight (lbs)');
    const spot = await box(weight);
    await main(page).getByRole('combobox', { name: 'Lift' }).fill('Zercher Squat');
    await expect(main(page).getByText(NEW_LIFT)).toBeVisible();
    await page.mouse.click(spot.x + spot.width / 2, spot.y + spot.height / 2);
    await expect(weight).toBeFocused();
    // The note stays once the field is left, as a line under it rather than over the fields (#2199).
    await expect(main(page).getByText(NEW_LIFT)).toHaveClass(/newLift/);
  });

  test('at 1280 by 800 Tab from the Lift field with the full list open moves to Weight (#2192)', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/non-cycle/new');
    await main(page).getByRole('combobox', { name: 'Lift' }).click();
    await expect(main(page).getByRole('listbox', { name: 'Catalog matches' })).toBeVisible();
    await page.keyboard.press('Tab');
    await expect(main(page).getByLabel('Weight (lbs)')).toBeFocused();
  });

  test('at 375 by 812 the empty-field list leaves the Weight input on screen (#2192)', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto('/non-cycle/new');
    await main(page).getByRole('combobox', { name: 'Lift' }).click();
    await expect(main(page).getByRole('listbox', { name: 'Catalog matches' })).toBeVisible();
    const weight = await box(main(page).getByLabel('Weight (lbs)'));
    expect(weight.y + weight.height).toBeLessThanOrEqual(812);
    await expect(main(page).getByLabel('Weight (lbs)')).toBeInViewport({ ratio: 1 });
  });

  test('at 1280 by 800 the near-miss suggestion in a stretched note still takes its click (#2192, #2199)', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/non-cycle/new');
    const lift = main(page).getByRole('combobox', { name: 'Lift' });
    await lift.fill('Bnech Press');
    await main(page).getByRole('button', { name: 'Bench Press', exact: true }).click();
    await expect(lift).toHaveValue('Bench Press');
  });

  test('says a name is a new lift before Save set, and still once the field is left (#2199)', async ({ page }) => {
    await page.goto('/non-cycle/new');
    const lift = main(page).getByRole('combobox', { name: 'Lift' });
    await lift.fill('Sled Drag');
    await expect(main(page).getByText(NEW_LIFT)).toBeVisible();
    await main(page).getByLabel('Weight (lbs)').fill('90');
    await expect(main(page).getByText(NEW_LIFT)).toBeVisible();
    await expect(main(page).getByRole('button', { name: 'Save set' })).toBeVisible();
  });

  test('offers the catalog lift for a near-miss name, and fills it in (#2199)', async ({ page }) => {
    await page.goto('/non-cycle/new');
    const lift = main(page).getByRole('combobox', { name: 'Lift' });
    await lift.fill('Bench Pres');
    // Leave the field; on desktop the open list lies over Weight, so it isn't clicked (#2164).
    await lift.press('Tab');
    await main(page).getByRole('button', { name: 'Bench Press', exact: true }).click();
    await expect(lift).toHaveValue('Bench Press');
    await expect(main(page).getByText(/New lift/)).toHaveCount(0);
  });

  test('at 375 by 812 the near-miss suggestion is a thumb-sized target (#2199)', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto('/non-cycle/new');
    const lift = main(page).getByRole('combobox', { name: 'Lift' });
    await lift.fill('Bench Pres');
    await lift.press('Tab');
    expect((await box(main(page).getByRole('button', { name: 'Bench Press', exact: true }))).height).toBeGreaterThanOrEqual(44);
  });
});

// On a phone the open list or message pushes the fields down (#2164). It closed as a tap elsewhere
// pressed, so the fields moved before the tap was released and its click missed: Save set saved
// nothing (#2244).
test.describe('at 375 by 812 a tap below the open list or message lands where it was aimed (#2244)', () => {
  test.use({ viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true });

  test.beforeEach(async ({ request }) => {
    const query = PICKER_LIFT_NAMES.map((name) => `lifts=${encodeURIComponent(name)}`).join('&');
    await request.get(`${MOCK_API}/__reset?${query}`);
  });

  /** Taps once at the middle of where `target` is shown now, as a finger does. */
  async function tapWhereShown(page: Page, target: Locator) {
    const { x, y, width, height } = await box(target);
    await page.touchscreen.tap(x + width / 2, y + height / 2);
  }

  for (const [state, typed] of [
    ['a short list', 'RDL'],
    ['a list for a near-miss name', 'Bench Pres'],
    ['the new-lift message', 'Zercher Squat'],
  ] as const) {
    for (const target of ['Reps', 'Save set'] as const) {
      test(`${target} takes the first tap with ${state} open`, async ({ page }) => {
        await page.goto('/non-cycle/new');
        await expect(main(page).getByLabel('Date')).not.toHaveValue('');
        const lift = main(page).getByRole('combobox', { name: 'Lift' });
        const reps = main(page).getByLabel('Reps', { exact: true });
        await main(page).getByLabel('Weight (lbs)').fill('100');
        await reps.fill('5');
        await lift.tap();
        await lift.fill(typed);
        await expect(
          state === 'the new-lift message' ?
            main(page).getByText(NEW_LIFT)
          : main(page).getByRole('listbox', { name: 'Catalog matches' }),
        ).toBeVisible();

        if (target === 'Reps') {
          await tapWhereShown(page, reps);
          await expect(reps).toBeFocused();
        } else {
          await tapWhereShown(page, main(page).getByRole('button', { name: 'Save set' }));
          await expect(main(page).getByText(/^Logged .*, set 1: 100 lbs × 5\.$/)).toBeVisible();
        }
        // Closed once the tap is over.
        await expect(lift).toHaveAttribute('aria-expanded', 'false');
      });
    }
  }

  test('a tap on a lift picks that lift and nothing under the list', async ({ page }) => {
    await page.goto('/non-cycle/new');
    await expect(main(page).getByLabel('Date')).not.toHaveValue('');
    const lift = main(page).getByRole('combobox', { name: 'Lift' });
    await lift.tap();
    await lift.fill('RDL');
    await tapWhereShown(page, main(page).getByRole('option', { name: 'Romanian Deadlift (RDL)' }));
    await expect(lift).toHaveValue('Romanian Deadlift');
    await expect(lift).toBeFocused();
    await expect(main(page).getByRole('listbox')).toHaveCount(0);
  });
});

test('at phone size the save confirmation is on screen without scrolling, and a new lift starts with no weight (#2138)', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto('/non-cycle/new');
  await main(page).getByLabel('Lift').fill('Squat');
  await main(page).getByLabel('Weight (lbs)').fill('245');
  await main(page).getByLabel('Reps').fill('3');
  await main(page).getByRole('button', { name: 'Save set' }).click();

  const confirmation = main(page).getByText('Logged Squat, set 1: 245 lbs × 3.');
  await expect(confirmation).toBeVisible();
  await expect(confirmation).toBeInViewport();
  await expect(main(page).getByLabel('Weight (lbs)')).toHaveValue('245');

  // The carried weight is the Squat's: another lift starts empty.
  await main(page).getByLabel('Lift').fill('Bench Press');
  await expect(main(page).getByLabel('Weight (lbs)')).toHaveValue('');
});

/** Expects `locator`'s whole bounding box to come to rest inside the viewport, its top and bottom. */
async function expectWhollyOnScreen(page: Page, locator: Locator) {
  const height = page.viewportSize()?.height ?? 0;
  await expect
    .poll(async () => {
      const box = await locator.boundingBox();
      return box ? { top: box.y >= 0, bottom: box.y + box.height <= height } : null;
    })
    .toEqual({ top: true, bottom: true });
}

// 375 by 812 is the page at full height; 375 by 667 is a phone the size of an iPhone SE, or one
// that tall once the browser's own bars take their share. A real phone's keyboard, kept open by
// the Go key, leaves less still (#2253).
for (const height of [812, 667]) {
  test(`at 375 by ${height} a set saved by Enter in Reps shows its confirmation, each time (#2253)`, async ({ page }) => {
    await page.setViewportSize({ width: 375, height });
    await page.goto('/non-cycle/new');
    await main(page).getByLabel('Lift').fill('Squat');
    await main(page).getByLabel('Weight (lbs)').fill('245');
    const reps = main(page).getByLabel('Reps');
    // The phone keyboard's Go key: the form submits from Reps, and focus stays there (#1988).
    await reps.fill('3');
    await reps.press('Enter');

    // Still a live region, so a screen reader hears it.
    // It says what was saved, so the set needn't be looked up in the list below the form (#2330).
    const status = main(page).locator('[aria-live="polite"]').filter({ hasText: 'Logged Squat, set 1:' });
    await expect(status).toHaveText('Logged Squat, set 1: 245 lbs × 3.');
    await expect(reps).toBeFocused();
    await expect(reps).toBeInViewport({ ratio: 1 });
    await expectWhollyOnScreen(page, status);

    // The next set, now that the saved set is listed under the form.
    await reps.fill('3');
    await reps.press('Enter');
    const second = main(page).locator('[aria-live="polite"]').filter({ hasText: 'Logged Squat, set 2:' });
    await expect(second).toHaveText('Logged Squat, set 2: 245 lbs × 3.');
    await expect(reps).toBeInViewport({ ratio: 1 });
    await expectWhollyOnScreen(page, second);
    // A repeat save is marked new: its line carries the highlight, not just a changed digit (#2329).
    expect(await second.locator('span').evaluate((el) => getComputedStyle(el).animationName)).toContain('savedFlash');
  });
}
