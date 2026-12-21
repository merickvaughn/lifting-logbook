import { test, expect, type APIRequestContext, type Locator, type Page } from './fixtures';

// Changes to a macrocycle in progress, each made through its page and read back (#2239):
// rescheduling a workout, ending the macrocycle early, changing a custom program's length, and
// switching program. The API's side of each is tested in apps/api.

// Mock API base. Host pinned to 127.0.0.1 (not localhost): IPv4-only dev servers + Windows
// localhost -> ::1 (#741). The PORT is injected per-run by playwright.config.ts (#746).
const MOCK_API = process.env.PLAYWRIGHT_MOCK_API_URL ?? 'http://127.0.0.1:3004';

/**
 * Clicks until `landed` shows. A click before the page hydrates does nothing, so the first click on
 * each page goes through this; once one has landed, the page has hydrated.
 */
async function clickOnceHydrated(button: Locator, landed: Locator) {
  await expect(async () => {
    if (!(await landed.isVisible())) await button.click({ timeout: 1_000 });
    await expect(landed).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 20_000 });
}

/**
 * The date on the dashboard's card for a workout, its week opened first if it's collapsed. Every
 * program here has one workout a week, so workout 2 is week 2's.
 */
async function dashboardDate(page: Page, workoutNum: number) {
  const toggle = page.getByRole('button', { name: new RegExp(`^Week ${workoutNum}( Current week)?$`) });
  const date = page.locator(`a[href="/macrocycle/1/workout/${workoutNum}/detail"]`).locator('time');
  await clickOnceHydrated(toggle, date);
  return date;
}

const isReschedule = (method: string, url: string) =>
  method === 'PATCH' && url.endsWith('/programs/5-3-1/macrocycles/1/workouts/1/reschedule');

test.describe('rescheduling a workout', () => {
  test('from its details page moves it on the dashboard', async ({ page, request }) => {
    await request.get(`${MOCK_API}/__reset`);
    await page.goto('/macrocycle/1');
    await expect(await dashboardDate(page, 1)).toHaveText('2025-01-06');

    await page.goto('/macrocycle/1/workout/1/detail');
    const newDate = page.getByLabel('New date');
    await clickOnceHydrated(page.getByRole('button', { name: 'Reschedule' }), newDate);
    await newDate.fill('2025-01-09');
    const sent = page.waitForRequest((req) => isReschedule(req.method(), req.url()));
    await page.getByRole('button', { name: 'Move', exact: true }).click();
    expect((await sent).postDataJSON()).toMatchObject({ newDate: '2025-01-09' });
    await expect(page.getByText('2025-01-09 (rescheduled)')).toBeVisible();
    // Both outlast the refresh that brought in the new date (#2472).
    await expect(page.getByRole('status').filter({ hasText: 'Workout moved to 2025-01-09.' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Reschedule' })).toBeFocused();

    await page.goto('/macrocycle/1');
    await page.reload();
    await expect(await dashboardDate(page, 1)).toHaveText('2025-01-09');
  });

  test('before it is logged has the logger save its sets on the new day', async ({ page, request }) => {
    await request.get(`${MOCK_API}/__reset`);
    await page.goto('/macrocycle/1/workout/1/detail');
    const newDate = page.getByLabel('New date');
    await clickOnceHydrated(page.getByRole('button', { name: 'Reschedule' }), newDate);
    await newDate.fill('2025-01-09');
    await page.getByRole('button', { name: 'Move', exact: true }).click();
    await expect(page.getByText('2025-01-09 (rescheduled)')).toBeVisible();

    await page.getByRole('link', { name: 'Start Logging' }).click();
    await expect(page.getByLabel('Date', { exact: true })).toHaveValue('2025-01-09');
    // A click before the page hydrates does nothing, so change lift first. Not to squat: the
    // logger opens on it, so it is current before hydration and the wait would prove nothing (#2598).
    const deadlift = page.getByRole('button', { name: 'Go to deadlift' });
    await clickOnceHydrated(deadlift, deadlift.and(page.locator('[aria-current="true"]')));
    const sent = page.waitForRequest((req) => req.method() === 'POST' && req.url().endsWith('/lift-records'));
    const sets = page.getByRole('region', { name: 'Working sets' });
    await sets.getByRole('button', { name: 'Log' }).first().click();
    expect((await sent).postDataJSON()).toMatchObject({ workoutNum: 1, lift: 'deadlift', date: '2025-01-09' });
  });

  test('and logging it on another day shows that day on its details page and the dashboard', async ({ page, request }) => {
    // withGroups makes the mock keep the sets logged here.
    await request.get(`${MOCK_API}/__reset?withGroups=true`);
    const moved = await request.patch(`${MOCK_API}/v1/programs/5-3-1/macrocycles/1/workouts/1/reschedule`, {
      data: { newDate: '2025-01-09' },
    });
    expect(moved.ok()).toBe(true);
    await page.goto('/macrocycle/1/workout/1');
    const date = page.getByLabel('Date', { exact: true });
    await expect(date).toHaveValue('2025-01-09');
    // A date filled in before the page hydrates is never sent, so change lift first. Not to squat:
    // the logger opens on it, so it is current before hydration and the wait would prove nothing (#2598).
    const deadlift = page.getByRole('button', { name: 'Go to deadlift' });
    await clickOnceHydrated(deadlift, deadlift.and(page.locator('[aria-current="true"]')));
    await date.fill('2025-01-10');
    const saved = page.waitForResponse((res) => res.request().method() === 'POST' && res.url().endsWith('/lift-records'));
    await page.getByRole('region', { name: 'Working sets' }).getByRole('button', { name: 'Log' }).first().click();
    expect((await saved).request().postDataJSON()).toMatchObject({ date: '2025-01-10' });

    await page.goto('/macrocycle/1/workout/1/detail');
    await expect(page.locator('time').first()).toHaveText('2025-01-10');
    await page.goto('/macrocycle/1');
    await page.reload();
    await expect(await dashboardDate(page, 1)).toHaveText('2025-01-10');
  });

  test('from a logged workout’s date row moves it on the dashboard', async ({ page, request }) => {
    // The date row reschedules a workout whose sets are all logged; until then it only dates the
    // sets to come. withGroups makes the mock keep the sets logged here.
    await request.get(`${MOCK_API}/__reset?withGroups=true`);
    for (const lift of ['squat', 'deadlift']) {
      for (const setNum of [1, 2, 3]) {
        const res = await request.post(`${MOCK_API}/v1/programs/5-3-1/lift-records`, {
          data: { program: '5-3-1', macrocycleNum: 1, workoutNum: 1, date: '2025-01-06', lift, setNum, weight: 200, reps: 5 },
        });
        expect(res.status()).toBe(201);
      }
    }
    await page.goto('/macrocycle/1/workout/1');
    const date = page.getByLabel('Date', { exact: true });
    await expect(date).toHaveValue('2025-01-06');
    // A date filled in before the page hydrates is never sent, so change lift first.
    const deadlift = page.getByRole('button', { name: 'Go to deadlift' });
    await clickOnceHydrated(deadlift, deadlift.and(page.locator('[aria-current="true"]')));

    const sent = page.waitForRequest((req) => isReschedule(req.method(), req.url()));
    const reloaded = page.waitForEvent('load');
    await date.fill('2025-01-10');
    expect((await sent).postDataJSON()).toMatchObject({ newDate: '2025-01-10' });
    // The page reloads itself once the sets have moved, and shows the date the API now gives.
    await reloaded;
    await expect(date).toHaveValue('2025-01-10');

    await page.goto('/macrocycle/1');
    await page.reload();
    await expect(await dashboardDate(page, 1)).toHaveText('2025-01-10');
  });
});

test('on a phone, opening the move form brings it into view and focuses it', async ({ page, request }) => {
  await request.get(`${MOCK_API}/__reset`);
  await page.setViewportSize({ width: 375, height: 600 });
  await page.goto('/macrocycle/1/workout/1/detail');
  const form = page.getByRole('group', { name: 'Reschedule workout' });
  await clickOnceHydrated(page.getByRole('button', { name: 'Reschedule' }), form);
  await expect(form).toBeFocused();
  await expect(form).toBeInViewport({ ratio: 1 });
});

// The submit button is disabled while the write runs, which in a browser drops its focus (#2472).
test('a failed move or skip says why and keeps focus on its button', async ({ page, request }) => {
  await request.get(`${MOCK_API}/__reset`);
  await page.route(/\/workouts\/1\/(reschedule|skip)/, (route) =>
    route.fulfill({ status: 500, contentType: 'application/json', body: '{"statusCode":500,"message":"down"}' }),
  );
  await page.goto('/macrocycle/1/workout/1/detail');

  const newDate = page.getByLabel('New date');
  await clickOnceHydrated(page.getByRole('button', { name: 'Reschedule' }), newDate);
  await newDate.fill('2025-01-09');
  const move = page.getByRole('button', { name: 'Move', exact: true });
  await move.click();
  await expect(page.getByText('Failed to reschedule. Please try again.')).toBeVisible();
  await expect(move).toBeFocused();

  await page.getByRole('button', { name: '⊘ Mark as Skipped' }).click();
  const skip = page.getByRole('button', { name: 'Skip Workout' });
  await skip.click();
  await expect(page.getByRole('alert').filter({ hasText: /skip/i })).toBeVisible();
  await expect(skip).toBeFocused();
});

test.describe('ending a macrocycle early', () => {
  async function reviewNext(page: Page) {
    await page.goto('/macrocycle/1');
    const end = page.getByRole('button', { name: 'End Macrocycle 1 and start the next' });
    await clickOnceHydrated(page.getByRole('button', { name: 'Start next macrocycle…' }), end);
    // The lifter is told what is unlogged before ending it.
    await expect(page.getByText('This ends Macrocycle 1, with 0 of 12 workouts logged,')).toBeVisible();
    return end;
  }

  test('starts the next one, and History lists the ended one as Unfinished', async ({ page, request }) => {
    await request.get(`${MOCK_API}/__reset`);
    await (await reviewNext(page)).click();
    await expect(page.getByRole('heading', { name: 'Macrocycle 2 has started' })).toBeVisible();
    await expect(page.getByText('The macrocycle you ended is listed in History as “Unfinished”.')).toBeVisible();

    await page.goto('/history');
    const tab = page.getByRole('tab', { name: 'Macrocycles' });
    await clickOnceHydrated(tab, tab.and(page.locator('[aria-selected="true"]')));
    // 2025-01-06 is the day the mock's Macrocycle 1 started, and the day of its only sets.
    const ended = page.getByRole('row').filter({ hasText: '2025-01-06' });
    await expect(ended.getByRole('cell', { name: 'Unfinished', exact: true })).toBeVisible();
    await expect(ended).not.toContainText('(current)');
    const current = page.getByRole('row').filter({ hasText: '(current)' });
    await expect(current.getByRole('cell', { name: 'In progress', exact: true })).toBeVisible();
  });

  test('says so when it was already ended somewhere else, and changes nothing', async ({ page, request }) => {
    await request.get(`${MOCK_API}/__reset`);
    const end = await reviewNext(page);
    // Another tab ends Macrocycle 1 while this one is on Review.
    const elsewhere = await request.post(`${MOCK_API}/v1/macrocycles/next`, {
      data: { fromProgram: '5-3-1', program: '5-3-1', expectedMacrocycleNum: 1, macrocycleDate: '2025-04-07' },
    });
    expect(elsewhere.status()).toBe(201);

    const refused = page.waitForResponse(
      (res) => res.request().method() === 'POST' && res.url().endsWith('/macrocycles/next'),
    );
    await end.click();
    const response = await refused;
    expect(response.status()).toBe(409);
    expect(await response.json()).toMatchObject({ code: 'macrocycle-not-current' });
    await expect(page.getByRole('heading', { name: 'Macrocycle 1 has already ended' })).toBeFocused();
    await expect(page.getByText('The next one was started somewhere else, so nothing was changed here.')).toBeVisible();

    await page.getByRole('link', { name: 'Go to the current macrocycle' }).click();
    await expect(page).toHaveURL(/\/macrocycle\/2$/);
    await expect(page.getByRole('heading', { name: 'Macrocycle 2', exact: true })).toBeVisible();
  });
});

test.describe('the program of a macrocycle in progress', () => {
  /** Saves a custom program of one Back Squat workout a week, and makes it active. */
  async function activeCustomProgram(request: APIRequestContext, lengthWeeks: number) {
    const row = { week: 1, offset: 0, lift: 'Back Squat', order: 1, sets: 3, reps: 5, amrap: false };
    const plan = { increment: 5, warmUpPct: '0.4,0.5,0.6', wtDecrementPct: 0, activation: '' };
    const created = await request.post(`${MOCK_API}/v1/programs/custom`, {
      data: { name: 'Squat Block', lengthWeeks, specs: [{ ...row, ...plan }] },
    });
    const { id } = (await created.json()) as { id: string };
    expect((await request.post(`${MOCK_API}/v1/programs/${id}/switch`)).status()).toBe(200);
  }

  test('a custom program’s new length re-dates its workouts', async ({ page, request }) => {
    // Mon/Wed/Fri.
    await request.get(`${MOCK_API}/__reset?withSchedule=true`);
    await activeCustomProgram(request, 2);
    await page.goto('/macrocycle/1');
    await expect(page.getByRole('heading', { name: /^Week \d+/ })).toHaveCount(2);
    await expect(await dashboardDate(page, 1)).toHaveText('2025-01-06');

    // The editor re-dates from the browser's day, here a Tuesday.
    await page.clock.setFixedTime('2025-03-04T12:00:00');
    await page.goto('/programs');
    const editCustom = page.getByRole('button', { name: 'Edit Custom' });
    await clickOnceHydrated(page.getByRole('tab', { name: 'My Programs' }), editCustom);
    await editCustom.click();
    await page.getByRole('button', { name: 'Edit', exact: true }).click();
    const length = page.getByLabel('Macrocycle length in weeks (optional)');
    await expect(length).toHaveValue('2', { timeout: 15_000 });
    await length.fill('4');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    // Saved and re-dated: the editor closes after both.
    await expect(length).toHaveCount(0, { timeout: 15_000 });

    await page.goto('/macrocycle/1');
    await expect(page.getByRole('heading', { name: /^Week \d+/ })).toHaveCount(4);
    for (const [i, day] of ['2025-03-05', '2025-03-07', '2025-03-10', '2025-03-12'].entries()) {
      await expect(await dashboardDate(page, i + 1)).toHaveText(day);
    }
  });

  test('a confirmed switch opens the new program’s macrocycle', async ({ page, request }) => {
    await request.get(`${MOCK_API}/__reset`);
    // 5-3-1 is on Macrocycle 2, so Macrocycle 1 can only be the new program's.
    await request.post(`${MOCK_API}/v1/macrocycles/next`, {
      data: { fromProgram: '5-3-1', program: '5-3-1', expectedMacrocycleNum: 1, macrocycleDate: '2025-04-07' },
    });
    await page.goto('/macrocycle/2');
    await expect(page.getByRole('heading', { name: 'Week 12' })).toBeVisible();

    await page.goto('/programs');
    const choose = page.getByRole('button', { name: 'Choose This Program' });
    const dialog = page.getByRole('dialog', { name: /^Switch to Reverse Pyramid Training/ });
    await clickOnceHydrated(choose.and(page.locator('[aria-describedby="program-name-rpt"]')), dialog);
    await dialog.getByRole('button', { name: 'Confirm Switch' }).click();

    await expect(page).toHaveURL(/\/macrocycle\/1$/, { timeout: 15_000 });
    await expect(page.getByRole('heading', { name: 'Macrocycle 1', exact: true })).toBeVisible();
    // Reverse Pyramid Training runs 8 weeks, and 5-3-1 runs 12.
    await expect(page.getByRole('heading', { name: /^Week \d+/ })).toHaveCount(8);

    await page.goto('/programs');
    const name = page.getByRole('heading', { name: /^Reverse Pyramid Training/ });
    await expect(name.locator('..').getByText('Current', { exact: true })).toBeVisible();
  });
});
