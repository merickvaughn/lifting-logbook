import { test, expect } from './fixtures';

// Mock API base. Host pinned to 127.0.0.1 (not localhost): IPv4-only dev servers + Windows
// localhost -> ::1 (#741). The PORT is injected per-run by playwright.config.ts so concurrent
// worktree runs don't collide (#746); the literal is a fallback for a bare `playwright test`.
const MOCK_API = process.env.PLAYWRIGHT_MOCK_API_URL ?? 'http://127.0.0.1:3004';

test.beforeEach(async ({ request }) => {
  // The Import wizard's Source step lists custom programs; opt the mock into one
  // so the wizard renders its normal flow when reached via the hub link.
  await request.get(`${MOCK_API}/__reset?withCustomProgram=true`);
});

// ---------------------------------------------------------------------------
// Settings hub: the section tabs are present and cross-navigate.
// ---------------------------------------------------------------------------

test('settings hub exposes the sections and the sub-nav cross-navigates', async ({ page }) => {
  await page.goto('/settings');

  const subNav = page.getByRole('navigation', { name: 'Settings sections' });
  await expect(subNav.getByRole('link', { name: 'Training Maxes' })).toHaveAttribute(
    'href',
    '/settings/training-maxes',
  );
  await expect(subNav.getByRole('link', { name: 'Strength Goals' })).toHaveAttribute(
    'href',
    '/settings/strength-goals',
  );
  await expect(subNav.getByRole('link', { name: 'Schedule' })).toHaveAttribute(
    'href',
    '/settings/schedule',
  );
  await expect(subNav.getByRole('link', { name: 'Weight Rounding' })).toHaveAttribute(
    'href',
    '/settings/weight-rounding',
  );
  await expect(subNav.getByRole('link', { name: 'Units' })).toHaveAttribute(
    'href',
    '/settings/units',
  );

  // The hub ends with the build identity (#1878). The e2e server has no GIT_SHA.
  await expect(page.getByText('Local build')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Roadmap', exact: true })).toBeVisible();

  // The sub-nav actually moves between sections and marks the target active.
  await subNav.getByRole('link', { name: 'Weight Rounding' }).click();
  await expect(page).toHaveURL(/\/settings\/weight-rounding$/);
  await expect(
    page.getByRole('navigation', { name: 'Settings sections' }).getByRole('link', { name: 'Weight Rounding' }),
  ).toHaveAttribute('aria-current', 'page');
});

// ---------------------------------------------------------------------------
// Settings hub: the Units section round-trips the lbs/kg preference.
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Training maxes: the offer to set up a max for a lift with sets and none (#1246).
// ---------------------------------------------------------------------------

// spec: use-case-17
test('training maxes offers setup for a lift with logged sets and no max', async ({ page, request }) => {
  await request.get(`${MOCK_API}/__reset?withMissingMax=true`);
  await page.goto('/settings/training-maxes');

  const section = page.getByRole('region', { name: 'Lifts without a training max' });
  const input = section.getByLabel('Romanian Deadlift training max', { exact: true });
  await expect(input).toHaveValue('100');
  await expect(section.getByText('Estimated from 100 lbs × 5 on 6 Jan 2025')).toBeVisible();

  await section.getByRole('button', { name: "Don't ask again" }).click();
  const hidden = section.getByText('Hidden from prompts (1)');
  await expect(hidden).toBeVisible();
  await hidden.click();
  await section.getByRole('button', { name: 'Ask again' }).click();
  await expect(section.getByText(/Hidden from prompts/)).toHaveCount(0);

  await section.getByRole('button', { name: 'Set up' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Training max set up for Romanian Deadlift.' })).toBeFocused();
  await expect(page.getByRole('heading', { name: 'Lifts without a training max' })).toHaveCount(0);
  // The table below now lists the lift with its new max, saved under the stored id (#1290) and
  // named by the lift's name, as the prompt named it (#1291).
  await expect(page.getByRole('cell', { name: 'Romanian Deadlift', exact: true })).toBeVisible();
  await expect(page.getByLabel('Romanian Deadlift training max', { exact: true })).toHaveValue('100');
});

// #1405: a training-maxes import can be undone once the wizard is gone, and the form then shows
// the restored max rather than the one the import wrote.
test('training maxes lists an import and undoes it, showing the restored max', async ({ page, request }) => {
  await request.get(`${MOCK_API}/__reset?withTrainingMaxImport=true`);
  await page.goto('/settings/training-maxes');

  const bench = page.getByLabel('Bench Press training max', { exact: true });
  await expect(bench).toHaveValue('210');
  const section = page.getByRole('region', { name: 'Imported training maxes' });
  // #3302: the top of the page links to the imports, each named by its lifts and program, with the
  // time in the browser's zone and no UTC.
  await page.getByRole('link', { name: 'Undo your training-max import' }).click();
  await expect(page).toHaveURL(/#training-max-imports-heading$/);
  await expect(section.getByText(/^Bench Press into /)).toBeVisible();
  await expect(section.getByText(/UTC/)).toHaveCount(0);
  await section.getByRole('button', { name: /^Undo the import of Bench Press into .+, \d{4}-\d{2}-\d{2} \d{2}:\d{2}$/ }).click();
  await section.getByRole('button', { name: 'Undo import', exact: true }).click();

  await expect(section.getByText('Undo complete: 1 restored.')).toBeFocused();
  await expect(bench).toHaveValue('200');
  await expect(section.getByRole('button', { name: /Undo the import of/ })).toHaveCount(0);
});

// spec: use-case-16
test('units section saves the selected weight unit', async ({ page }) => {
  await page.goto('/settings/units');

  await expect(page.getByRole('heading', { name: 'Units' })).toBeVisible();
  await page.getByLabel('Weight unit').selectOption('kg');
  // Exact: the page also has "Save distance" for the mid-thigh distance (#2272).
  await page.getByRole('button', { name: 'Save', exact: true }).click();

  await expect(page.getByText(/^Saved at /)).toBeVisible();
  await expect(page.getByLabel('Weight unit')).toHaveValue('kg');
});

test('training maxes names the page in its tab and lines its table up with the heading', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/settings/training-maxes');
  await expect(page).toHaveTitle('Training Maxes — Settings — Lifting Logbook');
  const heading = page.getByRole('heading', { name: 'Settings', level: 1 });
  const table = page
    .locator('section', { has: page.getByRole('heading', { name: 'Training Maxes', level: 2 }) })
    .getByRole('table');
  await expect(table).toBeVisible();
  // Not a narrow block centred under the heading and tabs (#1889).
  // A missing box gives -1 against -2, so it fails rather than passing.
  const [headingBox, tableBox] = await Promise.all([heading.boundingBox(), table.boundingBox()]);
  expect(Math.round(tableBox?.x ?? -1)).toBe(Math.round(headingBox?.x ?? -2));
});

test('units names the page in its tab', async ({ page }) => {
  await page.goto('/settings/units');
  await expect(page).toHaveTitle('Units — Settings — Lifting Logbook');
});

// ---------------------------------------------------------------------------
// Settings → Progression: the lifter's default progression saves and survives a reload (#1210).
// ---------------------------------------------------------------------------

test('progression section saves a default progression with its rep range', async ({ page }) => {
  await page.goto('/settings');
  await page
    .getByRole('navigation', { name: 'Settings sections' })
    .getByRole('link', { name: 'Progression' })
    .click();
  await expect(page).toHaveURL(/\/settings\/progression$/);
  await expect(page.getByRole('heading', { name: 'Progression' })).toBeVisible();

  await page.getByLabel('Default progression').selectOption('double');
  await page.getByLabel('Rep range bottom').fill('8');
  await page.getByLabel('Rep range top').fill('12');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText(/^Saved at /)).toBeVisible();

  await page.reload();
  await expect(page.getByLabel('Default progression')).toHaveValue('double');
  await expect(page.getByLabel('Rep range top')).toHaveValue('12');
});

// ---------------------------------------------------------------------------
// Settings → Data: the one action saves a dated archive (#947).
// ---------------------------------------------------------------------------

test('data section downloads the logbook as a dated zip', async ({ page }) => {
  await page.goto('/settings');
  await page
    .getByRole('navigation', { name: 'Settings sections' })
    .getByRole('link', { name: 'Data' })
    .click();
  await expect(page).toHaveURL(/\/settings\/data$/);
  await expect(page.getByRole('heading', { name: 'Data', exact: true })).toBeVisible();

  const downloadStarted = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download my data' }).click();
  const download = await downloadStarted;

  expect(download.suggestedFilename()).toMatch(/^lifting-logbook-export-\d{4}-\d{2}-\d{2}\.zip$/);
  expect(await download.failure()).toBeNull();
});

// ---------------------------------------------------------------------------
// Settings → Data: Clear data shows what it removes and the 30-day backup, changes nothing until
// confirmed, and the confirm control works from the keyboard (#1310).
// ---------------------------------------------------------------------------

test('clear data asks first, and its confirm button works from the keyboard', async ({ page }) => {
  const clears: string[] = [];
  page.on('request', (request) => {
    if (request.method() === 'POST' && request.url().endsWith('/users/me/training-data/clear')) {
      clears.push(request.postData() ?? '');
    }
  });
  await page.goto('/settings/data');
  await expect(page.getByText('No backups.')).toBeVisible();

  await page.getByRole('button', { name: 'Clear training data…' }).click();

  const confirm = page.getByRole('group', { name: 'Clear 51 rows?' });
  await expect(confirm.getByText('42 logged sets')).toBeVisible();
  await expect(confirm.getByText('2 macrocycles')).toBeVisible();
  await expect(confirm.getByText('4 training maxes')).toBeVisible();
  // The workouts the lifter finished or ended (#2850, #2931).
  await expect(confirm.getByText('3 finished or ended workouts')).toBeVisible();
  await expect(confirm).toContainText('kept for 30 days');
  await expect(page.getByRole('heading', { name: 'Clear 51 rows?' })).toBeFocused();
  expect(clears).toEqual([]);

  // From the focused heading, the first Tab reaches the confirm button.
  await page.keyboard.press('Tab');
  await expect(confirm.getByRole('button', { name: 'Clear 51 rows' })).toBeFocused();
  expect(clears).toEqual([]);
  await page.keyboard.press('Enter');

  // Not getByRole('status') alone: the Google Sheet section keeps an empty status for its own notices.
  await expect(page.getByRole('status').filter({ hasText: 'Cleared 51 rows. The backup is kept until' })).toBeVisible();
  expect(clears).toHaveLength(1);
  expect(JSON.parse(clears[0] ?? '{}')).toMatchObject({ counts: { liftRecords: 42, macrocycles: 2, trainingMaxes: 4, workoutEndMarks: 3 } });
  // The backup's line says what it holds (#2742).
  await expect(page.getByText(/From clearing your data on .*: 42 logged sets, 2 macrocycles, 4 training maxes and 3 finished or ended workouts\./)).toBeVisible();
  // With everything cleared, the page says so in Clear's place (#2742).
  await expect(page.getByRole('status').filter({ hasText: 'There’s nothing to clear' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Clear training data…' })).toHaveCount(0);
  // The button's name says which backup it restores (#2409).
  await expect(page.getByRole('button', { name: /^Restore, backup from / })).toBeVisible();
});

test('a restored backup says what came back under Backups, and Clear returns (#2742)', async ({ page }) => {
  await page.goto('/settings/data');
  await page.getByRole('button', { name: 'Clear training data…' }).click();
  await page.getByRole('button', { name: 'Clear 51 rows' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'There’s nothing to clear' })).toBeVisible();

  // The backup's sets can be listed for download.
  await page.getByRole('button', { name: /^Download sets, backup from / }).click();
  const backups = page.getByRole('region', { name: 'Backups' });
  await expect(backups.getByText('42 sets.')).toBeVisible();

  await page.getByRole('button', { name: /^Restore, backup from / }).click();

  await expect(backups.getByRole('status')).toHaveText(
    'Restored 42 logged sets, 2 macrocycles, 4 training maxes and 3 finished or ended workouts. A backup can be restored once, so it’s no longer listed below. Your training is back in History.',
  );
  await expect(page.getByText('No backups.')).toBeVisible();
  // Something is stored again, so Clear is back in place of the nothing-to-clear sentence.
  await expect(page.getByRole('button', { name: 'Clear training data…' })).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: 'There’s nothing to clear' })).toHaveCount(0);
});

test('a clear that fails leaves focus on its confirm button', async ({ page, request }) => {
  await request.get(`${MOCK_API}/__reset?withClearError=true`);
  await page.goto('/settings/data');
  await expect(page.getByText('No backups.')).toBeVisible();

  await page.getByRole('button', { name: 'Clear training data…' }).click();
  await expect(page.getByRole('heading', { name: 'Clear 51 rows?' })).toBeFocused();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');

  // Not getByRole('alert') alone: Next's route announcer is an empty alert too.
  await expect(page.getByRole('alert').filter({ hasText: 'Couldn’t clear your training data.' })).toBeVisible();
  // A disabled button would have lost focus to the page's body while the clear ran.
  await expect(page.getByRole('button', { name: 'Clear 51 rows' })).toBeFocused();
});

// ---------------------------------------------------------------------------
// Settings hub: the previously-orphaned /import wizard is reachable by link.
// ---------------------------------------------------------------------------

test('settings hub links to the Import wizard, which renders when reached', async ({ page }) => {
  await page.goto('/settings');

  await page.getByRole('link', { name: /Import data/i }).click();
  await expect(page).toHaveURL(/\/import$/);
  // A cold Next dev compile of the heavy import route can exceed the 5s default
  // on Windows; give the first render headroom (mirrors smoke.spec's 15s nav waits).
  await expect(page.getByRole('heading', { name: 'Import a file' })).toBeVisible({ timeout: 15_000 });
});

// ---------------------------------------------------------------------------
// Schedule: saving re-dates the current macrocycle, and clearing unschedules it (#1032).
// ---------------------------------------------------------------------------

test('schedule section re-dates the current macrocycle on save, and clearing unschedules it', async ({ page }) => {
  await page.goto('/settings/schedule');
  await expect(page.getByRole('heading', { name: 'Workout Schedule' })).toBeVisible({ timeout: 15_000 });
  const redate = page.getByRole('checkbox', { name: /re-date the workouts left in my current macrocycle/i });
  await expect(redate).toBeChecked();

  await page.getByRole('radio', { name: 'Fixed days' }).check();
  await page.getByRole('checkbox', { name: 'Tue' }).check();
  await page.getByRole('checkbox', { name: 'Thu' }).check();
  await page.getByRole('button', { name: 'Save schedule' }).click();
  // Not getByRole('status') alone: the compliance goal below keeps an empty status of its own (#3466).
  await expect(
    page.getByRole('status').filter({ hasText: /Re-dated 5 workouts in your current macrocycle, starting / }),
  ).toBeVisible();

  await page.getByRole('radio', { name: /No schedule/ }).check();
  await page.getByRole('button', { name: 'Save schedule' }).click();
  await expect(
    page.getByRole('status').filter({ hasText: 'Your current macrocycle is no longer scheduled.' }),
  ).toBeVisible();
});

// ---------------------------------------------------------------------------
// Strength goals follow the active theme (#1600): the page's colors come from the
// globals.css tokens, not from navy's values copied into inline styles.
// ---------------------------------------------------------------------------

for (const [theme, surface, borderStrong] of [
  ['iron', 'rgb(245, 245, 245)', 'rgb(204, 204, 204)'],
  ['navy', 'rgb(248, 249, 250)', 'rgb(221, 221, 221)'],
] as const) {
  test(`strength goals uses the ${theme} theme's colors`, async ({ page }) => {
    await page.addInitScript((t) => localStorage.setItem('theme', t), theme);
    await page.goto('/settings/strength-goals');
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);

    const main = page.getByRole('main');
    await expect(main.getByRole('button', { name: /Record new weight/ })).toHaveCSS(
      'background-color',
      surface,
    );
    const goalCard = main.getByText(/^Current max:/).first().locator('xpath=../..');
    await expect(goalCard).toHaveCSS('border-top-color', borderStrong);
  });
}
