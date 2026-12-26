import { test, expect, clickOnceHydrated } from './fixtures';

// Mock API base. Host pinned to 127.0.0.1 (not localhost): IPv4-only dev servers + Windows
// localhost -> ::1 (#741). The PORT is injected per-run by playwright.config.ts so concurrent
// worktree runs don't collide (#746); the literal is a fallback for a bare `playwright test`.
const MOCK_API = process.env.PLAYWRIGHT_MOCK_API_URL ?? 'http://127.0.0.1:3004';

test.beforeEach(async ({ request }) => {
  await request.get(`${MOCK_API}/__reset`);
});

// ---------------------------------------------------------------------------
// 1. Home page renders
// ---------------------------------------------------------------------------

test('home page renders with primary navigation', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Lifting Logbook' })).toBeVisible();
  await expect(page.getByRole('link', { name: /Current Macrocycle/i })).toBeVisible();
  await expect(page.getByRole('link', { name: /Get Started/i })).toBeVisible();
});

// #2870: the home page leads straight to History, at desktop and phone size.
for (const size of [
  { width: 1280, height: 800 },
  { width: 375, height: 812 },
]) {
  test(`home page links to History at ${size.width}px (#2870)`, async ({ page }) => {
    await page.setViewportSize(size);
    await page.goto('/');
    const history = page.getByRole('navigation', { name: 'Primary navigation' }).getByRole('link', { name: 'History' });
    await expect(history).toBeVisible();
    await history.click();
    await expect(page).toHaveURL(/\/history$/);
    await expect(page.getByRole('heading', { name: 'Lift History' })).toBeVisible();
  });
}

// ---------------------------------------------------------------------------
// 2. No active macrocycle → redirect to onboarding
// ---------------------------------------------------------------------------

test('no active macrocycle and no training maxes redirects to onboarding', async ({ page, request }) => {
  await request.get(`${MOCK_API}/__reset?noCurrentMacrocycle=true&noTrainingMaxes=true`);
  await page.goto('/macrocycle');
  await expect(page).toHaveURL(/\/onboarding/);
});

// #1550: training maxes but no current macrocycle (an import's Replace removed it) starts the
// next macrocycle from the stored maxes rather than sending the lifter through onboarding.
test('no active macrocycle with training maxes starts the next one from them', async ({ page, request }) => {
  await request.get(`${MOCK_API}/__reset?noCurrentMacrocycle=true`);
  const maxesBefore = await (await request.get(`${MOCK_API}/v1/programs/5-3-1/training-maxes`)).json();

  await page.goto('/macrocycle');
  await expect(page.getByRole('heading', { name: 'Start your next macrocycle' })).toBeVisible();
  await expect(page).toHaveURL(/\/macrocycle$/);
  // The shared form (#2317) names the program it starts; the mock's '5-3-1' preset shows its slug.
  await page.getByRole('button', { name: /^Start .+ macrocycle$/ }).click();

  await expect(page).toHaveURL(/\/macrocycle\/1/, { timeout: 15_000 });
  const maxesAfter = await (await request.get(`${MOCK_API}/v1/programs/5-3-1/training-maxes`)).json();
  expect(maxesAfter).toEqual(maxesBefore);
});

// ---------------------------------------------------------------------------
// 3. Onboarding flow → lands on macrocycle dashboard
// ---------------------------------------------------------------------------

// spec: use-case-8
test('onboarding: choose program → enter lifts → confirm → lands on macrocycle', async ({ page, request }) => {
  // The onboarding guard redirects to /macrocycle/<N> when a macrocycle already exists,
  // and to /macrocycle when training maxes exist (#1550), so this test must start from a
  // brand-new account: no macrocycle and no maxes.
  await request.get(`${MOCK_API}/__reset?noCurrentMacrocycle=true&noTrainingMaxes=true`);
  await page.goto('/onboarding');
  await expect(page.getByRole('heading', { name: 'Get Started' })).toBeVisible();

  // Step 1: Choose Method — pick "Enter training maxes" (weight-only, no reps needed)
  await page.getByRole('button', { name: 'Enter training maxes' }).click();
  await page.getByRole('button', { name: 'Next', exact: true }).click();

  // Step 2: Your Equipment — optional, so skip it (#2287)
  await page.getByRole('button', { name: 'Skip', exact: true }).click();

  // Step 3: Choose Program — switch to Intermediate tab, select RPT
  await page.getByRole('tab', { name: 'Intermediate' }).click();
  await page.getByRole('button', { name: /Reverse Pyramid Training/i }).click();

  // Detail view — confirm program selection (seeds RPT lifts into the next step)
  await page.getByRole('button', { name: 'Choose This Program' }).click();

  // Step 4: Enter Lifts — RPT's 9 lifts are pre-seeded; enter a TM for each
  const rptLifts = [
    'Bench Press', 'Barbell Row', 'Overhead Press',
    'Squat', 'Romanian Deadlift', 'Calf Raises',
    'Deadlift', 'Weighted Pull-ups', 'Dips',
  ];
  for (const lift of rptLifts) {
    await page.getByLabel(`${lift} weight`, { exact: true }).fill('225');
  }
  await page.getByRole('button', { name: 'Next', exact: true }).click();

  // Step 5: Confirm Maxes — submit to create the first macrocycle
  await page.getByRole('button', { name: 'Start My Program' }).click();

  // Should land on the macrocycle dashboard
  await expect(page).toHaveURL(/\/macrocycle\/1/, { timeout: 15_000 });
});

// ---------------------------------------------------------------------------
// 4. Macrocycle dashboard renders workouts
// ---------------------------------------------------------------------------

test('macrocycle dashboard renders workout grid', async ({ page }) => {
  await page.goto('/macrocycle');
  await expect(page).toHaveURL(/\/macrocycle\/1/);
  await expect(page.getByRole('heading', { name: 'Macrocycle 1' })).toBeVisible();
  // The grid renders one collapsible section per program week (issue #740). The mock
  // macrocycle's dates are all in the past, so no week is current and the week of the first
  // missed workout, Week 1, opens on arrival (#2926).
  await expect(page.getByRole('button', { name: 'Week 1', exact: true })).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByRole('button', { name: 'Week 12', exact: true })).toHaveAttribute('aria-expanded', 'false');
  await expect(page.locator('text=2025-01-06').first()).toBeVisible();
  // The expanded week counts its working sets, Planned against Done (#1019).
  const volume = page.getByRole('table', { name: 'Week 1 working sets by muscle group' });
  await expect(volume.locator('thead').getByRole('columnheader')).toHaveText(['Muscle', 'Planned', 'Done']);
  await expect(volume.getByRole('row', { name: /^Chest / })).toBeVisible();

  // The screen is discoverably labeled as the dashboard.
  // Within the page: the nav has a Dashboard link too (#2868).
  await expect(page.getByRole('main').getByText('Dashboard', { exact: true })).toBeVisible();

  // Macrocycle progress bar renders with an "N of M workouts" readout and an
  // accessible progressbar role. The regex keeps this robust to whatever
  // completed/total counts the mock fixture produces.
  await expect(page.getByText(/\d+ of \d+ workouts/)).toBeVisible();
  await expect(
    page.getByRole('progressbar', { name: 'Macrocycle progress' }),
  ).toBeVisible();
});

// ---------------------------------------------------------------------------
// 4a. Glossary: a heading's "?" link lands on the term's entry
// ---------------------------------------------------------------------------

test('dashboard glossary link opens the macrocycle entry', async ({ page }) => {
  await page.goto('/macrocycle/1');
  await page.getByRole('link', { name: 'What does “Macrocycle” mean?' }).click();
  await expect(page).toHaveURL(/\/glossary#macrocycle$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Glossary' })).toBeVisible();
  await expect(page.locator('#macrocycle')).toContainText('One complete run through a program');
  // The link is a soft navigation (pushState), so the highlight comes from the
  // data-targeted mark rather than :target.
  await expect(page.locator('#macrocycle')).toHaveAttribute('data-targeted', 'true');
  // The primary nav reaches the same page.
  await expect(page.getByRole('link', { name: 'Glossary' })).toHaveAttribute('href', '/glossary');
});

// ---------------------------------------------------------------------------
// 4b. Program page: a built-in program links to Clone Template (#976)
// ---------------------------------------------------------------------------

test('macrocycle program page links a built-in program to a copy in the editor', async ({ page }) => {
  await page.goto('/macrocycle/1/program');

  // The mock's active program is the 5-3-1 preset: headed by its catalog name, and offered as a
  // copy to customize, since a built-in can't be changed in place.
  await expect(page.getByRole('heading', { level: 1, name: '5/3/1' })).toBeVisible();
  await expect(page.getByText('Coming soon')).toHaveCount(0);
  await page.getByRole('link', { name: 'Customize Program' }).click();

  await expect(page).toHaveURL(/\/programs\?clone=531$/);
  await expect(page.getByRole('tab', { name: 'My Programs' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByLabel('Template to Clone')).toHaveValue('531');
  await expect(page.getByText(/A built-in program can’t be changed/)).toBeVisible();
});

test('macrocycle program page opens a custom program in the editor', async ({ page, request }) => {
  const row = { week: 1, offset: 0, increment: 5, sets: 3, reps: 5, amrap: false, warmUpPct: '', wtDecrementPct: 0, activation: '' };
  const created = await request.post(`${MOCK_API}/v1/programs/custom`, {
    data: { name: 'My Strength Block', specs: [{ ...row, lift: 'Squat', order: 1 }] },
  });
  const { id } = (await created.json()) as { id: string };
  expect((await request.post(`${MOCK_API}/v1/programs/${id}/switch`)).status()).toBe(200);

  await page.goto('/macrocycle/1/program');
  await expect(page.getByRole('heading', { level: 1, name: 'My Strength Block' })).toBeVisible();
  await page.getByRole('link', { name: 'Edit Program' }).click();

  await expect(page).toHaveURL(new RegExp(`/programs\\?edit=${id}$`));
  await expect(page.getByLabel('Program Name')).toHaveValue('My Strength Block', { timeout: 15_000 });
});

// ---------------------------------------------------------------------------
// 4c. Weekly working sets on the program views (#1018)
// ---------------------------------------------------------------------------

test('program views count weekly working sets per muscle', async ({ page }) => {
  await page.goto('/macrocycle/1/program');
  await expect(page.getByRole('table', { name: 'Weekly working sets by muscle group' })).toBeVisible();

  await page.goto('/programs');
  // The innermost box holding both the name and its View Details button is the card.
  const leangains = page
    .locator('div')
    .filter({ has: page.getByText('Leangains (Berkhan)', { exact: true }) })
    .filter({ has: page.getByRole('button', { name: 'View Details' }) })
    .last();
  await leangains.getByRole('button', { name: 'View Details' }).click();
  const table = page.getByRole('table', { name: 'Weekly working sets by muscle group' });
  await expect(table.getByRole('row', { name: /^Chest\b/ })).toContainText('9');
});

// ---------------------------------------------------------------------------
// 5. Workout logger renders sets/reps and accepts a log submission
// ---------------------------------------------------------------------------

test('workout logger renders planned sets and accepts a submission', async ({ page }) => {
  await page.goto('/macrocycle/1/workout/1');

  // Working sets section must be present — confirms the workout loaded and rendered
  await expect(page.getByRole('region', { name: 'Working sets' })).toBeVisible();

  // Working set inputs have known aria-labels; require them to be present
  const weightInput = page.getByLabel('Weight in lbs').first();
  await expect(weightInput).toBeVisible();
  await weightInput.fill('255');

  const logBtn = page.getByRole('button', { name: 'Log' }).first();
  await expect(logBtn).toBeEnabled();
  await logBtn.click();

  // Working sets section still present after logging (no unwanted navigation)
  await expect(page.getByRole('region', { name: 'Working sets' })).toBeVisible();
});

test('workout logger adds a modification, toggles it on, and logs it with the set (#1152)', async ({ page }) => {
  await page.goto('/macrocycle/1/workout/1');

  // The first click after the load can land before hydration and be lost (#3043).
  const name = page.getByLabel('Modification name');
  await clickOnceHydrated(page.getByRole('button', { name: 'Add modification' }), name);
  await name.fill('Paused');
  await page.getByRole('button', { name: 'Save modification' }).click();
  await expect(page.getByRole('button', { name: 'Paused', pressed: true })).toBeVisible();

  const logged = page.waitForRequest((req) => req.method() === 'POST' && req.url().endsWith('/lift-records'));
  await page.getByRole('button', { name: 'Log' }).first().click();

  expect((await logged).postDataJSON()).toEqual(expect.objectContaining({ modifications: ['mod-1'] }));
  await expect(page.getByText(/× \d+ · Paused/)).toBeVisible();
});

test('workout logger logs a load amount beside the set and shows it, such as Vest 20 lb (#2157)', async ({ page, request }) => {
  await request.post(`${MOCK_API}/v1/lifts/modifications`, {
    data: { lift: 'Squat', name: 'Vest', takesAmount: true, defaultAmount: 20 },
  });
  await page.goto('/macrocycle/1/workout/1');

  // The first click after the load can land before hydration and be lost (#3043). Once it lands
  // the toggle is pressed, so it isn't clicked off again.
  const amount = page.getByLabel('Vest amount (lb)');
  await clickOnceHydrated(page.getByRole('button', { name: 'Vest', pressed: false }), amount);
  await expect(amount).toHaveValue('20');

  const logged = page.waitForRequest((req) => req.method() === 'POST' && req.url().endsWith('/lift-records'));
  await page.getByRole('button', { name: 'Log' }).first().click();

  expect((await logged).postDataJSON()).toEqual(
    expect.objectContaining({ modifications: ['mod-1'], modificationAmounts: { 'mod-1': 20 } }),
  );
  await expect(page.getByText(/× \d+ · Vest 20 lb/)).toBeVisible();
});

test("workout logger re-plans the sets from a modification's own max (#1153)", async ({ page, request }) => {
  const created = await request.post(`${MOCK_API}/v1/lifts/modifications`, {
    data: { lift: 'Squat', name: 'Wide stance', maxMode: 'own' },
  });
  const { id } = (await created.json()) as { id: string };
  await request.put(`${MOCK_API}/v1/programs/5-3-1/modification-maxes/${id}`, { data: { weight: 200 } });
  await page.goto('/macrocycle/1/workout/1');

  const weight = page.getByLabel('Weight in lbs').first();
  await expect(weight).toBeVisible();
  await expect(weight).not.toHaveValue('200');
  // The first click after the load can land before hydration and be lost (#3043). Once it lands
  // the toggle is pressed, so it isn't clicked off again.
  await clickOnceHydrated(
    page.getByRole('button', { name: 'Wide stance', pressed: false }),
    page.getByRole('button', { name: 'Wide stance', pressed: true }),
  );

  await expect(weight).toHaveValue('200');
  await expect(page.getByText("Planned from Wide stance's own max.")).toBeVisible();
});

// ---------------------------------------------------------------------------
// 6. Training maxes settings: values load, update reflected in history
// ---------------------------------------------------------------------------

test('training maxes page loads values and submits update', async ({ page }) => {
  await page.goto('/settings/training-maxes');

  // The page should show the current TMs from the mock (squat: 300 lbs)
  const squatInput = page.getByLabel('Squat training max');
  await expect(squatInput).toBeVisible();
  await expect(squatInput).toHaveValue('300');

  // Update squat TM
  await squatInput.fill('315');
  const saveBtn = page.getByRole('button', { name: 'Save' });
  await expect(saveBtn).toBeVisible();
  await saveBtn.click();

  // History section should be present
  await expect(page.locator('text=2025-01-01').first()).toBeVisible();
});

// ---------------------------------------------------------------------------
// 7. History page: both tabs render with data
// ---------------------------------------------------------------------------

test('history page tabs render lift history and TM timeline', async ({ page }) => {
  await page.goto('/history');

  // Lift History tab is active by default
  await expect(page.getByRole('tab', { name: 'Lift History' })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'TM Timeline' })).toBeVisible();

  // Lift History shows records from mock — assert the squat cell in the table,
  // not the hidden <option> in the lift filter <select>
  await expect(page.getByRole('cell', { name: 'Squat' }).first()).toBeVisible();

  // Switch to TM Timeline
  await page.getByRole('tab', { name: 'TM Timeline' }).click();
  // TM timeline groups entries by lift under an <h2> heading, named from the catalog even when
  // the entries are stored by id (#1500)
  await expect(page.getByRole('heading', { name: 'Bench Press' })).toBeVisible();
});

// #1197: the past-macrocycles list shows an imported macrocycle with its status and dates.
test('history page lists past macrocycles with status and dates', async ({ page }) => {
  await page.goto('/history');
  await page.getByRole('tab', { name: 'Macrocycles' }).click();

  const imported = page.getByRole('row').filter({ hasText: 'Imported' });
  // The last cell holds Undo for an import still on record (#1257); the mock records none.
  await expect(imported.getByRole('cell')).toHaveText(['1', '2024-09-02', '2024-10-25', 'Completed', 'Imported', '']);
  await expect(page.getByRole('row').filter({ hasText: '(current)' })).toContainText('In progress');
});

// ---------------------------------------------------------------------------
// 8. Programs page: catalog loads, switch dialog opens
// ---------------------------------------------------------------------------

test('programs page catalog loads and switch dialog can be opened', async ({ page }) => {
  await page.goto('/programs');

  await expect(page.getByRole('heading', { name: 'Programs' })).toBeVisible();

  // Multiple programs are available; click the first card's action button.
  await page.getByRole('button', { name: 'Choose This Program' }).first().click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Confirm Switch' })).toBeVisible();

  // Dismiss without switching
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByRole('dialog')).not.toBeVisible();
});

// ---------------------------------------------------------------------------
// 9. Strength goals: create → appears in list, delete → removed
// ---------------------------------------------------------------------------

test('strength goals: create a goal and delete it', async ({ page }) => {
  await page.goto('/settings/strength-goals');

  // The page loads training maxes and renders goal cards per lift
  await expect(page.getByRole('heading', { name: 'Strength Goals' })).toBeVisible();
  await expect(page.locator('text=Squat').first()).toBeVisible();

  // Switch to Absolute goal type for squat
  const absoluteBtn = page.getByRole('button', { name: /Absolute/i }).first();
  await absoluteBtn.click();

  // Fill in a target weight
  const targetInput = page.getByLabel(/Target weight for squat/i);
  await targetInput.fill('315');

  // Save the goal
  await page.getByRole('button', { name: 'Save goal for Squat' }).click();

  // Wait for save to succeed — the Remove button should now be visible
  await expect(page.getByRole('button', { name: 'Remove goal for Squat' })).toBeVisible({ timeout: 5_000 });

  // Delete the goal
  await page.getByRole('button', { name: 'Remove goal for Squat' }).click();

  // Remove button should disappear once deleted
  await expect(page.getByRole('button', { name: 'Remove goal for Squat' })).toHaveCount(0, { timeout: 5_000 });
});

// ---------------------------------------------------------------------------
// 10. Persistent app nav: present across screens, escapes the Programs page
// ---------------------------------------------------------------------------

test('primary nav persists and provides an escape route from Programs', async ({ page }) => {
  await page.goto('/programs');

  // The Programs page used to be a dead-end; the global nav now offers a way out.
  const nav = page.getByRole('navigation', { name: 'Primary' });
  await expect(nav).toBeVisible();

  await nav.getByRole('link', { name: 'History' }).click();
  await expect(page).toHaveURL(/\/history/);

  // The brand wordmark links back to the current macrocycle from anywhere.
  await page.getByRole('link', { name: 'Lifting Logbook' }).click();
  await expect(page).toHaveURL(/\/macrocycle\/1/);

  // So does the Dashboard link, which shows as the current page once there (#2868).
  await nav.getByRole('link', { name: 'Programs' }).click();
  await expect(page).toHaveURL(/\/programs/);
  const dashboard = nav.getByRole('link', { name: 'Dashboard' });
  await dashboard.click();
  await expect(page).toHaveURL(/\/macrocycle\/1$/);
  await expect(dashboard).toHaveAttribute('aria-current', 'page');
});
