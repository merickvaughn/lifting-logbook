import { test, expect } from './fixtures';

// Mock API base. Host pinned to 127.0.0.1 (not localhost): IPv4-only dev servers + Windows
// localhost -> ::1 (#741). The PORT is injected per-run by playwright.config.ts so concurrent
// worktree runs don't collide (#746); the literal is a fallback for a bare `playwright test`.
const MOCK_API = process.env.PLAYWRIGHT_MOCK_API_URL ?? 'http://127.0.0.1:3004';

// The heavy /import route compiles on-demand in Next dev. On Windows local dev the first,
// cold compile of ImportWizard can exceed Playwright's 30s default test timeout, so the
// first navigating test would otherwise fail at page.goto before any assertion runs. Warm
// the route once here (with generous headroom) so every test navigates to an already-
// compiled /import. CI (Linux) compiles fast enough that this is effectively a no-op.
// See https://github.com/merickvaughn/lifting-logbook/issues/698.
test.beforeAll(async ({ browser }, testInfo) => {
  test.setTimeout(120_000);
  const page = await browser.newPage({ baseURL: testInfo.project.use.baseURL });
  await page.goto('/import', { timeout: 90_000 });
  await expect(page.getByRole('heading', { name: 'Import a file' })).toBeVisible({ timeout: 90_000 });
  await page.close();
});

// The mock's active program is the 5-3-1 template, which the picker preselects. Opt the
// mock into a custom program too; a test targets it by selecting it.
test.beforeEach(async ({ request }) => {
  await request.get(`${MOCK_API}/__reset?withCustomProgram=true`);
});

test('import wizard: a user on a template with no custom program can import (#1115)', async ({ page, request }) => {
  // The mock's active program is the 5-3-1 template; this reset leaves no custom program.
  await request.get(`${MOCK_API}/__reset`);
  await page.goto('/import');

  await expect(page.getByRole('heading', { name: 'Import a file' })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText('Analyze needs a program to import into')).toHaveCount(0);
  await expect(page.getByLabel('Program')).toHaveValue('5-3-1');
  await page.getByLabel('CSV file').setInputFiles({
    name: 'training_maxes.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from('Date Updated,Lift,Weight\n1/1/2026,Squat,300\n1/1/2026,Bench,210'),
  });
  await page.getByRole('button', { name: 'Analyze' }).click();

  await expect(page.getByText('Training Maxes')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Next', exact: true })).toBeVisible();
});

// spec: use-case-12
test('import wizard: Source → Classify → Review → Preview → Done', async ({ page }) => {
  await page.goto('/import');

  // Source step: pick a custom program and upload a CSV.
  await expect(page.getByRole('heading', { name: 'Import a file' })).toBeVisible({ timeout: 15_000 });
  await page.getByLabel('Program').selectOption({ label: 'My Custom Program' });
  await page.getByLabel('CSV file').setInputFiles({
    name: 'training_maxes.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from('Date Updated,Lift,Weight\n1/1/2026,Squat,300\n1/1/2026,Bench,210'),
  });
  await page.getByRole('button', { name: 'Analyze' }).click();

  // Classify step: detected destination + reasons.
  await expect(page.getByText('Training Maxes')).toBeVisible();
  await expect(page.getByText(/Why this classification/i)).toBeVisible();

  await page.getByRole('button', { name: 'Next', exact: true }).click(); // → Map columns
  await page.getByRole('button', { name: 'Next', exact: true }).click(); // → Review
  await page.getByRole('button', { name: 'Next', exact: true }).click(); // → Preview

  // Preview step: count pills summarising creates/updates/skips + commit action.
  await expect(page.getByRole('heading', { name: 'Preview changes' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Commit import' })).toBeEnabled();

  await page.getByRole('button', { name: 'Commit import' }).click();

  // Done step: success banner + undo affordance (batchId is set by the mock).
  await expect(page.getByText('Import complete')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Undo this import' })).toBeVisible();
});

// Each new step kept the last one's scroll position, with its heading cut off at the top (#3506).
test('import wizard: each new step opens at its heading, focused, at 375 px (#3506)', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto('/import');
  await expect(page.getByRole('heading', { name: 'Import a file' })).toBeVisible({ timeout: 15_000 });
  await page.getByLabel('Program').selectOption({ label: 'My Custom Program' });
  await page.getByLabel('CSV file').setInputFiles({
    name: 'training_maxes.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from('Date Updated,Lift,Weight\n1/1/2026,Squat,300\n1/1/2026,Bench,210'),
  });
  // Scrolled to the bottom, as a lifter is when they reach Next.
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await page.getByRole('button', { name: 'Analyze' }).click();

  for (const heading of ['What we found', 'Map columns', 'Review', 'Preview changes']) {
    const h = page.getByRole('heading', { name: heading, exact: true });
    await expect(h).toBeFocused();
    await expect(h).toBeInViewport({ ratio: 1 });
    // The step count above it shows too, clear of the app's sticky header.
    const header = await page.getByRole('banner').first().boundingBox();
    const count = await page.getByText(/^Step \d/).boundingBox();
    if (!header || !count) throw new Error('the app header or the step count has no box');
    expect(count.y).toBeGreaterThanOrEqual(header.y + header.height);
    if (heading === 'Preview changes') break;
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await page.getByRole('button', { name: 'Next', exact: true }).click();
  }
});

// The import wizard's primary button had the browser's thin dark ring on its dark fill (#3519).
test('import wizard: Commit import shows a 2 px focus ring from the keyboard (#3519)', async ({ page }, testInfo) => {
  await page.goto('/import');
  await expect(page.getByRole('heading', { name: 'Import a file' })).toBeVisible({ timeout: 15_000 });
  await page.getByLabel('Program').selectOption({ label: 'My Custom Program' });
  await page.getByLabel('CSV file').setInputFiles({
    name: 'training_maxes.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from('Date Updated,Lift,Weight\n1/1/2026,Squat,300\n1/1/2026,Bench,210'),
  });
  await page.getByRole('button', { name: 'Analyze' }).click();
  await page.getByRole('button', { name: 'Next', exact: true }).click(); // → Map columns
  await page.getByRole('button', { name: 'Next', exact: true }).click(); // → Review
  await page.getByRole('button', { name: 'Next', exact: true }).click(); // → Preview
  const commit = page.getByRole('button', { name: 'Commit import' });
  await expect(commit).toBeEnabled();

  // From Back by keyboard, so the ring is the keyboard one (:focus-visible).
  await page.getByRole('button', { name: 'Back', exact: true }).focus();
  await page.keyboard.press('Tab');
  await expect(commit).toBeFocused();
  const ring = await commit.evaluate((el) => {
    const style = getComputedStyle(el);
    return { width: parseFloat(style.outlineWidth), style: style.outlineStyle };
  });
  expect(ring.style).toBe('solid');
  expect(ring.width).toBeGreaterThanOrEqual(2);
  // Clipped wider than the button, since the ring is outside its box.
  const box = await commit.boundingBox();
  if (!box) throw new Error('Commit import has no box');
  const clip = { x: box.x - 12, y: box.y - 12, width: box.width + 24, height: box.height + 24 };
  await page.screenshot({ path: testInfo.outputPath('commit-focus-ring.png'), clip });
});

test('import wizard REVIEW: rows spelling one lift differently can be kept apart (#1135)', async ({ page, request }) => {
  await request.get(`${MOCK_API}/__reset?withSpellingCollision=true`);
  await page.goto('/import');

  await expect(page.getByRole('heading', { name: 'Import a file' })).toBeVisible({ timeout: 15_000 });
  await page.getByLabel('CSV file').setInputFiles({
    name: 'training_maxes.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from('Date Updated,Lift,Weight\n1/1/2025,Squat,300\n1/1/2026,Back Squat,320'),
  });
  await page.getByRole('button', { name: 'Analyze' }).click();
  await expect(page.getByText('Training Maxes')).toBeVisible();
  await page.getByRole('button', { name: 'Next', exact: true }).click(); // → Map columns
  await page.getByRole('button', { name: 'Next', exact: true }).click(); // → Review

  const notice = page.getByRole('status').filter({ hasText: 'are both Back Squat' });
  await expect(notice).toContainText('Back Squat and Squat are both Back Squat');

  await notice.getByRole('button', { name: 'Compound' }).nth(1).click();
  await notice.getByRole('button', { name: 'Keep Squat as a custom lift' }).click();

  await expect(notice).toHaveCount(0);
  await expect(page.getByLabel('Weight for Squat (custom)')).toHaveValue('300');
});

test('import wizard REVIEW: goal rows spelling one lift differently can be kept apart (#1169)', async ({ page, request }) => {
  await request.get(`${MOCK_API}/__reset?withGoalSpellingCollision=true`);
  await page.goto('/import');

  await expect(page.getByRole('heading', { name: 'Import a file' })).toBeVisible({ timeout: 15_000 });
  await page.getByLabel('CSV file').setInputFiles({
    name: 'strength_goals.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from('Lift,Current TM,Intermediate\nSquat,250,350\nBack Squat,250,400'),
  });
  await page.getByRole('button', { name: 'Analyze' }).click();
  await expect(page.getByText('Strength Goals')).toBeVisible();
  await page.getByRole('button', { name: 'Next', exact: true }).click(); // → Map columns
  await page.getByRole('button', { name: 'Next', exact: true }).click(); // → Review

  const notice = page.getByRole('status').filter({ hasText: 'are both Back Squat' });
  await expect(notice).toContainText('Squat and Back Squat are both Back Squat');

  await notice.getByRole('button', { name: 'Compound' }).first().click();
  await notice.getByRole('button', { name: 'Keep Squat as a custom lift' }).click();

  await expect(notice).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Exclude Squat (custom)' })).toBeVisible();

  // The mock reports two creates only if the override reached it on the dry run and the commit.
  await page.getByRole('button', { name: 'Next', exact: true }).click(); // → Preview
  await page.getByRole('button', { name: 'Commit import' }).click();
  await expect(page.getByText('Import complete')).toBeVisible();
  await expect(page.getByText('2 created')).toBeVisible();
});

test('import wizard REVIEW: remove a TM row then commit', async ({ page }) => {
  await page.goto('/import');

  await page.getByLabel('CSV file').setInputFiles({
    name: 'training_maxes.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from('Date Updated,Lift,Weight\n1/1/2026,Squat,300\n1/1/2026,Bench,210'),
  });
  await page.getByRole('button', { name: 'Analyze' }).click();
  await expect(page.getByText('Training Maxes')).toBeVisible();

  await page.getByRole('button', { name: 'Next', exact: true }).click(); // → Map columns
  await page.getByRole('button', { name: 'Next', exact: true }).click(); // → Review

  // Review step: editable training-max list with two rows.
  await expect(page.getByRole('heading', { name: 'Review' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Remove squat' })).toBeVisible();

  // Remove the squat row — it disappears from the editable list.
  await page.getByRole('button', { name: 'Remove squat' }).click();
  await expect(page.getByRole('button', { name: 'Remove squat' })).not.toBeVisible();

  await page.getByRole('button', { name: 'Next', exact: true }).click(); // → Preview
  await expect(page.getByRole('heading', { name: 'Preview changes' })).toBeVisible();

  await page.getByRole('button', { name: 'Commit import' }).click();
  await expect(page.getByText('Import complete')).toBeVisible();
});

test('import wizard DONE: undo import restores rows', async ({ page }) => {
  await page.goto('/import');

  await page.getByLabel('CSV file').setInputFiles({
    name: 'training_maxes.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from('Date Updated,Lift,Weight\n1/1/2026,Squat,300\n1/1/2026,Bench,210'),
  });
  await page.getByRole('button', { name: 'Analyze' }).click();
  await expect(page.getByText('Training Maxes')).toBeVisible();

  await page.getByRole('button', { name: 'Next', exact: true }).click(); // → Map columns
  await page.getByRole('button', { name: 'Next', exact: true }).click(); // → Review
  await page.getByRole('button', { name: 'Next', exact: true }).click(); // → Preview
  await page.getByRole('button', { name: 'Commit import' }).click();

  // Done step: undo button is visible (mock provides batchId).
  await expect(page.getByText('Import complete')).toBeVisible();
  const undoBtn = page.getByRole('button', { name: 'Undo this import' });
  await expect(undoBtn).toBeVisible();

  await undoBtn.click();

  // After undo: result replaces the button.
  await expect(page.getByText(/Undo complete/)).toBeVisible();
  await expect(page.getByText(/2 removed/)).toBeVisible();
});

test('import wizard MAP_COLUMNS: fuzzy-matched columns shown; override unmapped column enables Next', async ({ page, request }) => {
  // Override the default reset to enable the non-standard-columns scenario.
  await request.get(`${MOCK_API}/__reset?withCustomProgram=true&withNonStandardColumns=true`);

  await page.goto('/import');

  // Source step: upload a CSV with non-standard headers (Date, Exercise, Max Weight).
  await expect(page.getByRole('heading', { name: 'Import a file' })).toBeVisible({ timeout: 15_000 });
  await page.getByLabel('CSV file').setInputFiles({
    name: 'nonstandard.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from('Date,Exercise,Max Weight\n1/1/2026,Squat,300'),
  });
  await page.getByRole('button', { name: 'Analyze' }).click();

  // Classify step: mock classifies as Training Maxes.
  await expect(page.getByText('Training Maxes')).toBeVisible();
  await page.getByRole('button', { name: 'Next', exact: true }).click();

  // MAP_COLUMNS step: mapping table is shown with the fuzzy-matched source columns.
  await expect(page.getByRole('heading', { name: 'Map columns' })).toBeVisible();
  await expect(page.getByRole('table', { name: 'Column mappings' })).toBeVisible();

  // Nothing matched the required `lift`, and "Exercise" matched nothing — alert visible,
  // Next disabled until a column is named for it.
  await expect(page.getByText('Some required fields are not yet mapped')).toBeVisible();
  const nextButton = page.getByRole('button', { name: 'Next', exact: true });
  await expect(nextButton).toBeDisabled();

  // Override the Exercise column → Lift.
  await page.getByLabel('Map column Exercise').selectOption({ label: 'Lift' });

  // Alert should disappear and Next should become enabled.
  await expect(page.getByText('Some required fields are not yet mapped')).not.toBeVisible();
  await expect(nextButton).toBeEnabled();

  // Clicking Next advances to the Review step.
  await nextButton.click();
  await expect(page.getByRole('heading', { name: 'Review' })).toBeVisible();
});

test('import wizard REVIEW: create a new lift for an unrecognized name, resolving every matching row', async ({ page, request }) => {
  // #911: an unrecognized lift name reaches REVIEW as an ambiguous row (never a
  // raw internal error), and the inline "create new lift" affordance lets
  // the user resolve it — and every other row sharing the same original text —
  // without leaving the wizard.
  await request.get(`${MOCK_API}/__reset?withCustomProgram=true&withAmbiguousLift=true`);

  await page.goto('/import');
  await expect(page.getByRole('heading', { name: 'Import a file' })).toBeVisible({ timeout: 15_000 });
  await page.getByLabel('CSV file').setInputFiles({
    name: 'lifts.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(
      'Program,Cycle #,Workout #,Date,Lift,Set #,Weight,Reps\n' +
        '5-3-1,1,1,2026-01-01,Drag Curls,1,90,10\n' +
        '5-3-1,1,1,2026-01-01,Drag Curls,2,90,8',
    ),
  });
  await page.getByRole('button', { name: 'Analyze' }).click();

  // Low-confidence: manual destination picker. Pick "Lift History".
  await expect(page.getByText(/couldn.t confidently tell/i)).toBeVisible();
  await page.getByRole('button', { name: /Lift History/ }).click();

  await page.getByRole('button', { name: 'Next', exact: true }).click(); // Map → Review
  await expect(page.getByRole('heading', { name: 'Review' })).toBeVisible();

  // Both ambiguous rows surface the create-new affordance for the same name.
  const prompts = page.getByText('No match — create "Drag Curls" as a new lift');
  await expect(prompts).toHaveCount(2);

  const createButtons = page.getByRole('button', { name: 'Create "Drag Curls" as a new lift' });
  await expect(createButtons.first()).toBeDisabled();

  // Pick a classification, then confirm — only the first row's chips/button are used;
  // the second row resolves via batch-matching, not a second creation.
  await page.getByRole('button', { name: 'Accessory' }).first().click();
  await expect(createButtons.first()).toBeEnabled();
  await createButtons.first().click();

  // Both rows resolve — the create-new prompt disappears everywhere.
  await expect(prompts).toHaveCount(0);

  await page.getByRole('button', { name: 'Next', exact: true }).click(); // Review → Preview
  await expect(page.getByRole('heading', { name: 'Preview changes' })).toBeVisible();
  await page.getByRole('button', { name: 'Commit import' }).click();

  await expect(page.getByText('Import complete')).toBeVisible();

  // #1273: the new lift has sets and no training max, so the result offers one.
  await expect(page.getByRole('heading', { name: 'Lifts without a training max' })).toBeVisible();
  const input = page.getByRole('spinbutton', { name: 'Drag Curls training max' });
  await expect(input).toHaveValue('107.5');
  await expect(page.getByText(/^Estimated from 90 lbs × 10 on 1 Jan/)).toBeVisible();
  const saved = page.waitForRequest((r) => r.method() === 'PATCH' && r.url().includes('/training-maxes'));
  await page.getByRole('button', { name: 'Set up' }).click();
  // Saved under the lift as its sets store it, the custom lift's id, not its name (#1290).
  expect((await saved).postDataJSON()).toEqual({ maxes: [{ lift: 'custom-1', weight: 107.5, unit: 'lbs' }] });
  await expect(page.getByRole('status').filter({ hasText: 'Training max set up for Drag Curls.' })).toBeFocused();
  await expect(page.getByRole('heading', { name: 'Lifts without a training max' })).toBeHidden();
});

for (const viewport of [
  { width: 1280, height: 800 },
  { width: 375, height: 812 },
]) {
  test(`import wizard REVIEW: Select all shown rows ticks and clears every row, at ${viewport.width}px (#2309)`, async ({ page, request }, testInfo) => {
    await request.get(`${MOCK_API}/__reset?withCustomProgram=true&withAmbiguousLift=true`);
    await page.setViewportSize(viewport);
    await page.goto('/import');
    await expect(page.getByRole('heading', { name: 'Import a file' })).toBeVisible({ timeout: 15_000 });
    await page.getByLabel('CSV file').setInputFiles({
      name: 'lifts.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from(
        'Program,Cycle #,Workout #,Date,Lift,Set #,Weight,Reps\n' +
          '5-3-1,1,1,2026-01-01,Drag Curls,1,90,10\n' +
          '5-3-1,1,1,2026-01-01,Drag Curls,2,90,8',
      ),
    });
    await page.getByRole('button', { name: 'Analyze' }).click();
    await page.getByRole('button', { name: /Lift History/ }).click();
    await page.getByRole('button', { name: 'Next', exact: true }).click(); // Map → Review
    await expect(page.getByRole('heading', { name: 'Review' })).toBeVisible();

    const selectAll = page.getByRole('checkbox', { name: 'Select all shown rows' });
    // The label around the box is the target (WCAG 2.2 SC 2.5.8).
    const target = await page.locator('label', { has: selectAll }).boundingBox();
    expect(target?.width).toBeGreaterThanOrEqual(24);
    expect(target?.height).toBeGreaterThanOrEqual(24);

    await selectAll.check();
    await expect(page.getByTestId('review-selection-status')).toHaveText('2 selected');
    await expect(page.getByRole('button', { name: 'Exclude selected' })).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath(`import-select-all-${viewport.width}.png`) });

    await selectAll.uncheck();
    await expect(page.getByTestId('review-selection-status')).toHaveText('Selection cleared');
    await expect(page.getByRole('button', { name: 'Exclude selected' })).toBeHidden();
  });
}
