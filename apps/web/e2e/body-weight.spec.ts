import { test, expect } from './fixtures';

// History's Measurements tab, formerly Body weight (#1629, #1866): the lifter's weigh-ins, to add, correct or delete one.

// Mock API base. Host pinned to 127.0.0.1 (not localhost): IPv4-only dev servers + Windows
// localhost -> ::1 (#741). The PORT is injected per-run by playwright.config.ts (#746).
const MOCK_API = process.env.PLAYWRIGHT_MOCK_API_URL ?? 'http://127.0.0.1:3004';

test.beforeEach(async ({ request }) => {
  await request.get(`${MOCK_API}/__reset`);
});

// spec: use-case-13
test('adds, edits and deletes a weigh-in on the Measurements tab', async ({ page }) => {
  await page.goto('/history');
  await page.getByRole('tab', { name: 'Measurements' }).click();
  await expect(page.getByRole('tab', { name: 'Measurements' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByText('No weigh-ins yet.')).toBeVisible();

  const putRequest = page.waitForRequest(
    (req) => req.method() === 'PUT' && req.url().endsWith('/body-weight/2026-12-01'),
  );
  await page.getByLabel('Date', { exact: true }).fill('2026-12-01');
  // Two decimals: the browser refused these on submit while the field had step="0.1".
  await page.getByLabel('Weight (lbs)', { exact: true }).fill('181.45');
  await page.getByRole('button', { name: 'Add weigh-in' }).click();
  expect((await putRequest).postDataJSON()).toEqual({ weight: 181.45, unit: 'lbs' });

  const list = page.getByRole('table', { name: 'Weigh-ins, newest first' });
  await expect(list.getByRole('row', { name: /2026-12-01 181\.45 lbs/ })).toBeVisible();
  // One weigh-in draws no chart, only a note (#2848).
  await expect(page.getByText('Your weight chart starts with your second weigh-in.')).toBeVisible();

  await page.getByRole('button', { name: 'Edit weigh-in of 2026-12-01' }).click();
  await page.getByLabel('Weight on 2026-12-01 (lbs)', { exact: true }).fill('180.6');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(list.getByRole('row', { name: /2026-12-01 180\.6 lbs/ })).toBeVisible();

  await page.getByRole('button', { name: 'Delete weigh-in of 2026-12-01' }).click();
  await page.getByRole('button', { name: 'Confirm delete: weigh-in of 2026-12-01' }).click();
  await expect(page.getByText('No weigh-ins yet.')).toBeVisible();
});

test('logs the day’s weight from the workout logger, which History lists (#2707)', async ({ page }) => {
  await page.goto('/macrocycle/1/workout/1');
  const date = await page.getByLabel('Date', { exact: true }).inputValue();

  const putRequest = page.waitForRequest((req) => req.method() === 'PUT' && req.url().endsWith(`/body-weight/${date}`));
  await page.getByLabel('Body weight (lbs)', { exact: true }).fill('183.2');
  await page.getByRole('button', { name: 'Save body weight' }).click();
  expect((await putRequest).postDataJSON()).toEqual({ weight: 183.2, unit: 'lbs' });
  await expect(page.getByText('Saved your body weight, 183.2 lbs.')).toBeAttached();

  await page.goto('/history');
  await page.getByRole('tab', { name: 'Measurements' }).click();
  const list = page.getByRole('table', { name: 'Weigh-ins, newest first' });
  await expect(list.getByRole('row', { name: new RegExp(`${date} 183\\.2 lbs`) })).toBeVisible();
});

// spec: rule-320
test('the workout’s start prompt saves a weigh-in with a decimal (#2873)', async ({ page, request }) => {
  // The journey's workout 1 has chin-ups and no weigh-in on its date, so it opens with the prompt.
  await request.get(`${MOCK_API}/__reset?withJourney=true`);
  await page.goto('/macrocycle/1/workout/1');
  const putRequest = page.waitForRequest((req) => req.method() === 'PUT' && /\/body-weight\/[\d-]+$/.test(req.url()));
  // The browser refused 177.6 while the prompt's field had step="0.5".
  await page.getByLabel('Body weight (lbs)', { exact: true }).fill('177.6');
  await page.getByRole('button', { name: 'Continue' }).click();
  expect((await putRequest).postDataJSON()).toEqual({ weight: 177.6, unit: 'lbs' });
  await expect(page.getByRole('button', { name: 'Continue' })).toHaveCount(0);
});

// spec: requirement-259, requirement-260
test('the workout’s start prompt names its date, and the Body weight row shows the save (#2913)', async ({ page, request }) => {
  await request.get(`${MOCK_API}/__reset?withJourney=true`);
  await page.goto('/macrocycle/1/workout/1');
  await expect(page.getByText(/It’s saved as your weigh-in for \w{3}, \w{3} \d{1,2}, \d{4}\./)).toBeVisible();
  await page.getByLabel('Body weight (lbs)', { exact: true }).fill('181');
  await page.getByRole('button', { name: 'Continue' }).click();

  await expect(page.getByRole('button', { name: 'Save body weight' })).toBeVisible();
  await expect(page.getByLabel('Body weight (lbs)', { exact: true })).toHaveValue('181');
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
});

// spec: requirement-266
test('the workout’s start prompt can change the date first, and saves the weigh-in for it (#2943)', async ({ page, request }) => {
  await request.get(`${MOCK_API}/__reset?withJourney=true`);
  await page.goto('/macrocycle/1/workout/1');
  const date = page.getByLabel('Date', { exact: true });
  // A date typed before React hydrates the field changes the page but not React's state (#2924).
  await expect
    .poll(() => date.evaluate((el) => Object.keys(el).some((key) => key.startsWith('__reactProps'))))
    .toBe(true);
  await date.fill('2025-01-02');
  await expect(page.getByText('It’s saved as your weigh-in for Thu, Jan 2, 2025.')).toBeVisible();
  await page.getByLabel('Body weight (lbs)', { exact: true }).fill('181');
  const saved = page.waitForRequest((req) => req.method() === 'PUT' && /\/body-weight\/\d{4}-\d{2}-\d{2}$/.test(req.url()));
  await page.getByRole('button', { name: 'Continue' }).click();
  const put = await saved;
  expect(put.url()).toMatch(/\/body-weight\/2025-01-02$/);
  expect(put.postDataJSON()).toEqual({ weight: 181, unit: 'lbs' });

  // The logger opens on the new date.
  await expect(page.getByLabel('Date', { exact: true })).toHaveValue('2025-01-02');
});

// spec: requirement-266, requirement-269
test('a date changed on the prompt is kept after leaving the workout and coming back (#2971)', async ({ page, request }) => {
  await request.get(`${MOCK_API}/__reset?withJourney=true`);
  await page.goto('/macrocycle/1/workout/1');
  const date = page.getByLabel('Date', { exact: true });
  // A date typed before React hydrates the field changes the page but not React's state (#2924).
  await expect
    .poll(() => date.evaluate((el) => Object.keys(el).some((key) => key.startsWith('__reactProps'))))
    .toBe(true);
  const moved = page.waitForRequest((req) => req.method() === 'PATCH' && req.url().endsWith('/workouts/1/reschedule'));
  await date.fill('2025-01-02');
  await page.getByLabel('Body weight (lbs)', { exact: true }).fill('181');
  await page.getByRole('button', { name: 'Continue' }).click();
  expect((await moved).postDataJSON()).toEqual({ newDate: '2025-01-02' });
  await expect(page.getByRole('button', { name: 'Save body weight' })).toBeVisible();

  // Away to History and Back, as the usability test did through "Past weigh-ins".
  await page.getByRole('link', { name: 'Past weigh-ins' }).click();
  await expect(page).toHaveURL(/\/history\?tab=measurements/);
  await page.goBack();
  await expect(page.getByLabel('Date', { exact: true })).toHaveValue('2025-01-02');
  // The logger, not the prompt: the chosen date has its weigh-in.
  await expect(page.getByRole('button', { name: 'Continue' })).toHaveCount(0);
  await expect(page.getByLabel('Body weight (lbs)', { exact: true })).toHaveValue('181');
});

// spec: requirement-271
test('a weigh-in saved on the prompt moves with the workout when the lifter says so (#3004)', async ({ page, request }) => {
  await request.get(`${MOCK_API}/__reset?withJourney=true`);
  await page.goto('/macrocycle/1/workout/1');
  const date = page.getByLabel('Date', { exact: true });
  // A date typed before React hydrates the field changes the page but not React's state (#2924).
  await expect
    .poll(() => date.evaluate((el) => Object.keys(el).some((key) => key.startsWith('__reactProps'))))
    .toBe(true);
  await date.fill('2025-01-02');
  await page.getByLabel('Body weight (lbs)', { exact: true }).fill('181');
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('button', { name: 'Save body weight' })).toBeVisible();

  const moved = page.waitForRequest(
    (req) => req.method() === 'PATCH' && req.url().endsWith('/workouts/1/reschedule') && req.postDataJSON()?.newDate === '2025-01-03',
  );
  await date.fill('2025-01-03');
  await expect(page.getByText('The workout is now on 2025-01-03. Your weigh-in of 181 lbs is still on 2025-01-02.')).toBeVisible();
  const saved = page.waitForRequest((req) => req.method() === 'PUT' && req.url().endsWith('/body-weight/2025-01-03'));
  const deleted = page.waitForRequest((req) => req.method() === 'DELETE' && req.url().endsWith('/body-weight/2025-01-02'));
  await page.getByRole('button', { name: 'Move it to 2025-01-03' }).click();
  expect((await saved).postDataJSON()).toMatchObject({ weight: 181, unit: 'lbs' });
  await deleted;
  await moved;
  await expect(page.getByLabel('Body weight (lbs)', { exact: true })).toHaveValue('181');

  // Away and Back: the moved workout's day has the weigh-in, so no prompt.
  await page.getByRole('link', { name: 'Past weigh-ins' }).click();
  await expect(page).toHaveURL(/\/history\?tab=measurements/);
  await page.goBack();
  await expect(page.getByLabel('Date', { exact: true })).toHaveValue('2025-01-03');
  await expect(page.getByRole('button', { name: 'Continue' })).toHaveCount(0);
  await expect(page.getByLabel('Body weight (lbs)', { exact: true })).toHaveValue('181');
});

test('finds weigh-ins in notes and saves the ticked ones in one request (#1630)', async ({ page }) => {
  await page.goto('/history');
  await page.getByRole('tab', { name: 'Measurements' }).click();
  await page.getByRole('button', { name: 'Find weigh-ins in my notes' }).click();

  const found = page.getByRole('table', { name: 'Weigh-ins found in your notes' });
  await expect(found.getByRole('checkbox', { name: 'Save 178.6 lbs for 2025-12-18' })).toBeChecked();
  await expect(found.getByRole('checkbox', { name: 'Save 179 lbs for 2025-12-20' })).not.toBeChecked();
  await expect(found.getByText('Conflict: another weight on this date; only one can be saved')).toHaveCount(2);

  await found.getByRole('checkbox', { name: 'Save 180 lbs for 2025-12-20' }).check();
  await expect(found.getByText('Conflict: this is the weight saved for this date')).toHaveCount(1);
  const batch = page.waitForRequest((req) => req.method() === 'POST' && req.url().endsWith('/body-weight/batch'));
  await page.getByRole('button', { name: 'Save 2 weigh-ins' }).click();
  expect((await batch).postDataJSON()).toEqual({
    entries: [
      { date: '2025-12-18', weight: 178.6, unit: 'lbs' },
      { date: '2025-12-20', weight: 180, unit: 'lbs' },
    ],
  });

  await expect(page.getByText('Saved 2 weigh-ins: 178.6 lbs for 2025-12-18; 180 lbs for 2025-12-20.')).toBeVisible();
  const list = page.getByRole('table', { name: 'Weigh-ins, newest first' });
  await expect(list.getByRole('row', { name: /2025-12-20 180 lbs/ })).toBeVisible();
  await expect(list.getByRole('row', { name: /2025-12-18 178\.6 lbs/ })).toBeVisible();
});

test('the weight chart labels can be read on a 390 px phone (#2863)', async ({ page, request }) => {
  for (const [date, weight] of [['2026-12-01', 182.4], ['2026-12-09', 181]] as const) {
    expect((await request.put(`${MOCK_API}/v1/body-weight/${date}`, { data: { weight, unit: 'lbs' } })).ok()).toBe(true);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/history');
  await page.getByRole('tab', { name: 'Measurements' }).click();
  const chart = page.getByRole('img', { name: /^Body weight from 2026-12-01 to 2026-12-09/ });
  await expect(chart).toBeVisible();
  // The viewBox follows the rendered width, so a label keeps its font size rather than shrinking to ~6 px.
  await expect.poll(async () => (await chart.locator('text').first().boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(11);
});
