import { test, expect, clickOnceHydrated, expectHydrated } from './fixtures';

// Mock API base. Host pinned to 127.0.0.1 (not localhost): IPv4-only dev servers + Windows
// localhost -> ::1 (#741). The PORT is injected per-run by playwright.config.ts so concurrent
// worktree runs don't collide (#746); the literal is a fallback for a bare `playwright test`.
const MOCK_API = process.env.PLAYWRIGHT_MOCK_API_URL ?? 'http://127.0.0.1:3004';

const EDIT = '/macrocycle/1/workout/1/detail/manage-lifts/edit';

// Next dev compiles a route on its first visit, which on Windows can exceed the default
// timeouts (#698). Warm it once so each test runs against a compiled route.
test.beforeAll(async ({ browser }, testInfo) => {
  test.setTimeout(120_000);
  const page = await browser.newPage({ baseURL: testInfo.project.use.baseURL });
  await page.goto(`${EDIT}/Squat`, { timeout: 90_000 });
  await page.close();
});

test.beforeEach(async ({ request }) => {
  await request.get(`${MOCK_API}/__reset`);
});

// #1190: the page 500'd for every lift, since the mock had no metadata route and nothing
// turned an unknown lift into notFound(). Non-404 failures are covered in page.test.tsx.
test('an unknown lift gets the not-found page with a 404', async ({ page }) => {
  const response = await page.goto(`${EDIT}/not-a-lift`);
  expect(response?.status()).toBe(404);
  // The app's own not-found page (#2228); a 500 would show neither this heading nor the 404.
  await expect(page.getByRole('heading', { level: 1, name: 'Page not found' })).toBeVisible();
});

test('a lift in the workout opens its edit form', async ({ page }) => {
  const response = await page.goto(`${EDIT}/Squat`);
  expect(response?.status()).toBe(200);
  await expect(page.getByRole('heading', { name: 'Edit Lift: Squat' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Save Changes' })).toBeVisible();
});

// #1017: the mock's "deadlift" is the catalog id, whose built-in muscles fill the editor.
test("shows a lift's built-in default muscles and where they came from", async ({ page }) => {
  await page.goto(`${EDIT}/deadlift`);
  await expect(page.getByLabel('Primary Muscles')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Remove Glutes' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Remove Forearms' })).toBeVisible();
  await expect(page.getByText('Source: Built-in defaults.')).toBeVisible();

  await page.getByRole('button', { name: 'Remove Glutes' }).click();
  await expect(page.getByText('Source: Your own.')).toBeVisible();
  await page.getByRole('button', { name: 'Reset' }).click();
  await expect(page.getByRole('button', { name: 'Remove Glutes' })).toBeVisible();
});

// #2293: the lifter's own how-to link saves with the lift's settings, reads back into the form,
// clears, and a link the API refuses shows its reason without leaving the page.
test("sets, refuses and clears the lifter's how-to video link (#2293)", async ({ page, request }) => {
  const LINK = 'https://www.instagram.com/p/squat-form/';
  const link = () => page.getByLabel('Your how-to video link (optional)');
  const save = async () => {
    const patched = page.waitForRequest((req) => req.method() === 'PATCH' && req.url().endsWith('/lifts/Squat/metadata'));
    await page.getByRole('button', { name: 'Save Changes' }).click();
    return (await patched).postDataJSON() as { demoUrl: string | null };
  };

  await page.goto(`${EDIT}/Squat`);
  await link().fill('http://example.com/squat');
  expect((await save()).demoUrl).toBe('http://example.com/squat');
  // Filtered by text: Next's route announcer is an empty alert too.
  await expect(
    page.getByRole('alert').filter({ hasText: 'Your how-to video link must be a web address starting with https://' }),
  ).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Edit Lift: Squat' })).toBeVisible();

  await link().fill(LINK);
  expect((await save()).demoUrl).toBe(LINK);
  await expect(page).toHaveURL(/\/detail\/manage-lifts$/);
  expect(await (await request.get(`${MOCK_API}/v1/lifts/Squat/metadata`)).json()).toMatchObject({ demoUrl: LINK });

  await page.goto(`${EDIT}/Squat`);
  await expect(link()).toHaveValue(LINK);
  await link().fill('');
  expect((await save()).demoUrl).toBeNull();
  await expect(page).toHaveURL(/\/detail\/manage-lifts$/);
  expect(await (await request.get(`${MOCK_API}/v1/lifts/Squat/metadata`)).json()).toMatchObject({ demoUrl: null });
});

// #2416: whichever page Save returns to says the settings were saved, once.
for (const { from, start, landed } of [
  { from: 'Manage Lifts', start: '/macrocycle/1/workout/1/detail/manage-lifts', landed: /\/detail\/manage-lifts$/ },
  { from: 'the workout’s Change link', start: '/macrocycle/1/workout/1?lift=deadlift', landed: /\/workout\/1\?lift=deadlift$/ },
]) {
  test(`saving from ${from} says so on the page it goes back to, and not after a reload (#2416)`, async ({ page }) => {
    await page.goto(start);
    // The first click after a load: on a loaded runner it can land before hydration and be lost,
    // leaving the link focused on the page it was meant to leave (#3040). If the link loaded the
    // edit page in full, Save is that page's first click; it isn't retried, since it re-enables
    // before the page it opens has loaded, so it waits for hydration instead.
    const save = page.getByRole('button', { name: 'Save Changes' });
    await clickOnceHydrated(page.locator('a[href*="/manage-lifts/edit/deadlift"]'), save);
    await expectHydrated(save);
    await save.click();

    const saved = page.getByRole('status').filter({ hasText: 'Saved Deadlift’s settings.' });
    await expect(saved).toBeVisible();
    await expect(saved).toBeFocused();
    await expect(page).toHaveURL(landed);

    await page.reload();
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(saved).toHaveCount(0);
  });
}

test('the saved message stays put when a set is logged under it (#2416)', async ({ page }) => {
  await page.goto('/macrocycle/1/workout/1?lift=deadlift&saved=deadlift');
  const saved = page.getByText('Saved Deadlift’s settings.');
  await expect(page).toHaveURL(/\?lift=deadlift$/);
  const refreshed = page.waitForResponse((res) => res.request().headers()['rsc'] !== undefined && res.url().includes('/workout/1'));
  await page.getByRole('button', { name: /^Log/ }).first().click();
  await refreshed;
  await expect(page.getByRole('button', { name: /^Edit/ }).first()).toBeVisible();
  await expect(saved).toBeVisible();
});

test("gives a lift's modification its own max (#1153)", async ({ page, request }) => {
  await request.post(`${MOCK_API}/v1/lifts/modifications`, { data: { lift: 'Squat', name: 'Paused' } });
  await page.goto(`${EDIT}/Squat`);

  const row = page.getByRole('group', { name: 'Paused' });
  await row.getByLabel('Max', { exact: true }).selectOption('own');
  await row.getByLabel('Own max (lbs)').fill('200');
  const patched = page.waitForRequest((req) => req.method() === 'PATCH' && req.url().includes('/lifts/modifications/'));
  const put = page.waitForRequest((req) => req.method() === 'PUT' && req.url().includes('/modification-maxes/'));
  await row.getByRole('button', { name: 'Save' }).click();

  expect((await patched).postDataJSON()).toEqual({ maxMode: 'own' });
  expect((await put).postDataJSON()).toEqual({ weight: 200 });
  await expect(row.getByText('Saved.')).toBeVisible();
});
