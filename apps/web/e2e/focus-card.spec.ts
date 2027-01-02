import { test, expect, type APIRequestContext, type Page } from './fixtures';

// Mock API base. Host pinned to 127.0.0.1 (not localhost): IPv4-only dev servers + Windows
// localhost -> ::1 (#741). The PORT is injected per-run by playwright.config.ts so concurrent
// worktree runs don't collide (#746); the literal is a fallback for a bare `playwright test`.
const MOCK_API = process.env.PLAYWRIGHT_MOCK_API_URL ?? 'http://127.0.0.1:3004';

// A focus block's card on /programs/focus (#2235). The page's day is fixed six days before the
// seeded Biceps month ends, so its renewal prompt shows. The seeds around it: Shoulders for the
// quarter from 1 October, which auto-rolls to a queued Back block on 1 January.
const TODAY = '2026-11-24';
const shoulders = /^Shoulders (Monthly|Quarterly|Custom)/;
const biceps = /^Biceps (Monthly|Quarterly|Custom)/;

// Warm the route once: its first cold compile in Next dev on Windows can outlast the default
// test timeout (#698).
test.beforeAll(async ({ browser }, testInfo) => {
  test.setTimeout(120_000);
  const page = await browser.newPage({ baseURL: testInfo.project.use.baseURL });
  await page.goto('/programs/focus', { timeout: 90_000 });
  await expect(page.getByRole('heading', { name: 'Focus work', level: 1 })).toBeVisible({ timeout: 90_000 });
  await page.close();
});

test.beforeEach(async ({ page, request }) => {
  await request.get(`${MOCK_API}/__reset?withFocusBlocks=${TODAY}`);
  await page.clock.setFixedTime(new Date(`${TODAY}T12:00:00`));
  await page.goto('/programs/focus');
});

/** Runs `edit`, waits for the answer to the `method` request it sends, and returns both. */
async function sent(page: Page, method: string, edit: () => Promise<unknown>) {
  const answered = page.waitForResponse(
    (res) => res.request().method() === method && new URL(res.url()).pathname.startsWith('/v1/focus/blocks'),
  );
  await edit();
  const response = await answered;
  return {
    status: response.status(),
    // The API's error code, on a refusal.
    code: response.ok() ? undefined : ((await response.json()) as { code?: string }).code,
    path: new URL(response.url()).pathname,
    body: response.request().postDataJSON() as Record<string, unknown>,
  };
}

async function open(page: Page, card: RegExp) {
  await page.getByRole('button', { name: card, expanded: false }).click();
  await expect(page.getByRole('button', { name: card, expanded: true })).toBeVisible();
}

const choice = (page: Page, group: string, option: string) =>
  page.getByRole('radiogroup', { name: group }).getByRole('radio', { name: option, exact: true });

/** The block as the mock stores it. */
async function stored(request: APIRequestContext, id: string) {
  const blocks = (await (await request.get(`${MOCK_API}/v1/focus/blocks?today=${TODAY}`)).json()) as { id: string; version: number }[];
  const block = blocks.find((b) => b.id === id);
  if (!block) throw new Error(`no block ${id}`);
  return block;
}

test('selection, overlap, progression and timer each save and are kept after a reload', async ({ page }) => {
  await open(page, shoulders);
  const pick = async (group: string, option: string) =>
    (await sent(page, 'PATCH', () => choice(page, group, option).click())).body;

  expect(await pick('Selection', 'Rotate')).toMatchObject({ selection: 'rotate' });
  expect(await pick('When planned work trains shoulders', 'Skip')).toMatchObject({ overlap: 'skip' });
  expect(await pick('Progression', 'RPE')).toMatchObject({ progression: 'rpe' });
  // Seeded at 10 s to set up, 45 s a set and 60 s of rest.
  const timer = await sent(page, 'PATCH', () => page.getByRole('button', { name: 'Increase Rest time' }).click());
  expect(timer.body).toMatchObject({ timer: { prep: 10, set: 45, rest: 75 } });

  await page.reload();
  await open(page, shoulders);
  await expect(choice(page, 'Selection', 'Rotate')).toBeChecked();
  await expect(choice(page, 'When planned work trains shoulders', 'Skip')).toBeChecked();
  await expect(choice(page, 'Progression', 'RPE')).toBeChecked();
  await expect(page.getByRole('status', { name: 'Rest time' })).toHaveText('1:15');
});

test('a running block and a queued one are removed once confirmed', async ({ page }) => {
  await open(page, biceps);
  await page.getByRole('button', { name: 'Remove this focus block' }).click();
  const active = await sent(page, 'DELETE', () => page.getByRole('button', { name: /^Confirm remove: Biceps/ }).click());
  expect(active).toMatchObject({ status: 204, path: '/v1/focus/blocks/fb-biceps' });
  await expect(page.getByRole('button', { name: biceps })).toHaveCount(0);
  await expect(page.getByRole('button', { name: shoulders })).toBeVisible();

  await page.getByRole('button', { name: /^Remove Back/ }).click();
  const queued = await sent(page, 'DELETE', () => page.getByRole('button', { name: /^Confirm remove: Back/ }).click());
  expect(queued).toMatchObject({ status: 204, path: '/v1/focus/blocks/fb-back' });
  await expect(page.getByRole('heading', { name: 'Up next' })).toHaveCount(0);

  await page.reload();
  await expect(page.getByRole('button', { name: shoulders })).toBeVisible();
  await expect(page.getByRole('button', { name: biceps })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Up next' })).toHaveCount(0);
});

test.describe('the renewal prompt', () => {
  const prompt = (page: Page) => page.getByRole('region', { name: 'Biceps focus block ending' });
  const queuedRow = (page: Page, area: string) => page.getByRole('button', { name: new RegExp(`^Remove ${area}`) });

  test('Renew queues the same area from the day after the block ends', async ({ page }) => {
    const created = await sent(page, 'POST', () =>
      prompt(page).getByRole('button', { name: 'Renew for December' }).click(),
    );
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ series: 'fs-2', area: 'Biceps', period: 'monthly', start: '2026-12-01' });
    await expect(queuedRow(page, 'Biceps')).toBeVisible();
    await expect(prompt(page)).toHaveCount(0);
  });

  test('Queue adds another area from the same day', async ({ page }) => {
    await prompt(page).getByRole('combobox', { name: 'Area or quality to follow Biceps' }).selectOption('Triceps');
    const created = await sent(page, 'POST', () => prompt(page).getByRole('button', { name: 'Queue' }).click());
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ series: 'fs-2', area: 'Triceps', start: '2026-12-01' });
    await expect(queuedRow(page, 'Triceps')).toBeVisible();
    await expect(prompt(page)).toHaveCount(0);
  });

  test('Let it end hides the prompt, and it stays hidden after a reload', async ({ page }) => {
    await prompt(page).getByRole('button', { name: 'Let it end' }).click();
    await expect(prompt(page)).toHaveCount(0);

    await page.reload();
    await expect(page.getByRole('button', { name: biceps })).toBeVisible();
    await expect(prompt(page)).toHaveCount(0);
  });

  // Two devices renewing one block: the API stores one follow-on and answers the other with 409
  // `focus-block-exists`.
  test('a renewal already made elsewhere says it didn’t save and shows the one that did', async ({ page, request }) => {
    await expect(prompt(page)).toBeVisible();
    const elsewhere = await request.post(`${MOCK_API}/v1/focus/blocks?today=${TODAY}`, {
      data: { ...(await stored(request, 'fb-biceps')), id: undefined, version: undefined, priority: undefined, start: '2026-12-01' },
    });
    expect(elsewhere.status()).toBe(201);

    const refused = await sent(page, 'POST', () =>
      prompt(page).getByRole('button', { name: 'Renew for December' }).click(),
    );
    expect(refused).toMatchObject({ status: 409, code: 'focus-block-exists' });
    await expect(page.getByRole('alert').filter({ hasText: 'Adding a Biceps block didn’t save' })).toBeVisible();
    await expect(queuedRow(page, 'Biceps')).toHaveCount(1);

    // The card still takes edits.
    await open(page, biceps);
    const edit = await sent(page, 'PATCH', () => choice(page, 'Progression', 'RPE').click());
    expect(edit.status).toBe(200);
    await expect(choice(page, 'Progression', 'RPE')).toBeChecked();
  });
});

test('a custom start date saves once it rests, or on leaving the field, and is kept after a reload', async ({ page, request }) => {
  await open(page, biceps);
  expect((await sent(page, 'PATCH', () => choice(page, 'Starts', 'Custom date').click())).body).toMatchObject({ align: 'custom' });

  const date = page.getByLabel('Start date', { exact: true });
  const rested = await sent(page, 'PATCH', () => date.fill('2026-11-10'));
  expect(rested.body).toMatchObject({ start: '2026-11-10' });
  await page.reload();
  await open(page, biceps);
  await expect(date).toHaveValue('2026-11-10');

  // A start still to come moves the block to Up next, so only leaving the field saves it.
  await date.fill('2026-12-10');
  const left = await sent(page, 'PATCH', () => date.blur());
  expect(left.body).toMatchObject({ start: '2026-12-10' });
  await page.reload();
  await expect(page.getByRole('button', { name: /^Remove Biceps/ })).toBeVisible();
  expect(await stored(request, 'fb-biceps')).toMatchObject({ start: '2026-12-10' });
});

test('changing a running block’s period restarts it this month', async ({ page, request }) => {
  await open(page, shoulders);
  // A month from 1 October would already be over, which would take the block off the page.
  const changed = await sent(page, 'PATCH', () => choice(page, 'Period', 'Monthly').click());
  expect(changed.body).toMatchObject({ period: 'monthly', start: '2026-11-01' });

  await page.reload();
  await expect(page.getByRole('button', { name: shoulders })).toContainText('Monthly');
  expect(await stored(request, 'fb-shoulders')).toMatchObject({ start: '2026-11-01', status: 'active' });
});

// The block changed on another device after this page read it, so the API answers 409
// `focus-block-stale`.
test('an edit to a block changed elsewhere says so, and can be made again', async ({ page, request }) => {
  await open(page, shoulders);
  const { version } = await stored(request, 'fb-shoulders');
  const elsewhere = await request.patch(`${MOCK_API}/v1/focus/blocks/fb-shoulders?today=${TODAY}`, {
    data: { version, overlap: 'anyway' },
  });
  expect(elsewhere.status()).toBe(200);

  const refused = await sent(page, 'PATCH', () => choice(page, 'Progression', 'RPE').click());
  expect(refused).toMatchObject({ status: 409, code: 'focus-block-stale' });
  await expect(page.getByRole('alert').filter({ hasText: 'changed after this page loaded it' })).toBeVisible();
  // The card shows the block as stored: the other device's overlap, and progression unchanged.
  await expect(choice(page, 'When planned work trains shoulders', 'Do it anyway')).toBeChecked();
  await expect(choice(page, 'Progression', 'Double progression')).toBeChecked();

  const again = await sent(page, 'PATCH', () => choice(page, 'Progression', 'RPE').click());
  expect(again.status).toBe(200);
  await page.reload();
  await open(page, shoulders);
  await expect(choice(page, 'Progression', 'RPE')).toBeChecked();
});
