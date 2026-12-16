import { test, expect, type APIRequestContext, type Page } from './fixtures';

// Mock API base. Host pinned to 127.0.0.1 (not localhost): IPv4-only dev servers + Windows
// localhost -> ::1 (#741). The PORT is injected per-run by playwright.config.ts so concurrent
// worktree runs don't collide (#746); the literal is a fallback for a bare `playwright test`.
const MOCK_API = process.env.PLAYWRIGHT_MOCK_API_URL ?? 'http://127.0.0.1:3004';

// The focus block a training phase suggests (#2478): offered once the phase is saved, and on the
// Focus page until it is added or turned down.

test.beforeEach(async ({ request }) => {
  await request.get(`${MOCK_API}/__reset`);
});

/** Today as the browser has it: both run on this machine. */
function today(): string {
  const now = new Date();
  return [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((part) => String(part).padStart(2, '0')).join('-');
}

async function addPhase(request: APIRequestContext, phase: string) {
  const res = await request.post(`${MOCK_API}/v1/phases`, { data: { setting: 'training', phase, startDate: today() } });
  expect(res.status()).toBe(201);
}

const card = (page: Page) => page.getByRole('region', { name: 'Focus block for your Power (plyometric) phase' });
const powerBlock = (page: Page) => page.getByRole('button', { name: /^Power Quarterly/ });

/** The page has read both the blocks and the phases, so a missing card means no suggestion. */
async function openFocus(page: Page) {
  const read = (path: string) =>
    page.waitForResponse((res) => res.request().method() === 'GET' && new URL(res.url()).pathname === path);
  const loaded = Promise.all([read('/v1/phases'), read('/v1/focus/blocks')]);
  await page.goto('/programs/focus');
  await loaded;
  await expect(page.getByRole('heading', { name: /^Active focus blocks/ })).toBeVisible();
}

test('the Focus page suggests a block for a Power phase, and adds it once confirmed', async ({ page, request }) => {
  await addPhase(request, 'power');
  await openFocus(page);
  await expect(card(page)).toContainText('Power Clean, Clean and Press, Push Press');
  await expect(powerBlock(page)).toHaveCount(0);

  await card(page).getByRole('button', { name: 'Add Power focus block' }).click();
  await expect(powerBlock(page)).toBeVisible();
  await expect(card(page)).toHaveCount(0);

  await openFocus(page);
  await expect(powerBlock(page)).toBeVisible();
  await expect(card(page)).toHaveCount(0);
});

test('a suggestion turned down stays away after a reload, until the phase changes', async ({ page, request }) => {
  await addPhase(request, 'power');
  await openFocus(page);
  const stored = page.waitForResponse((res) => res.request().method() === 'PATCH');
  await card(page).getByRole('button', { name: 'Don’t suggest for this phase' }).click();
  await stored;
  await expect(card(page)).toHaveCount(0);

  await openFocus(page);
  await expect(card(page)).toHaveCount(0);

  await page.goto('/settings/phases');
  await page.getByRole('button', { name: /^Edit Power/ }).click();
  await page.getByRole('combobox', { name: 'Training phase' }).selectOption({ label: 'Strength' });
  await page.getByRole('button', { name: 'Save training phase' }).click();
  await expect(page.getByText('Also start a Maximal strength focus block from this phase’s start?')).toBeFocused();
  await page.getByRole('button', { name: 'Not now' }).click();

  await openFocus(page);
  await expect(page.getByRole('region', { name: 'Focus block for your Strength phase' })).toBeVisible();
});

test('saving a Power phase offers the block, and the link opens it on Focus work', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto('/settings/phases');
  await page.getByRole('button', { name: 'Add training phase' }).click();
  await page.getByRole('combobox', { name: 'Training phase' }).selectOption({ label: 'Power (plyometric)' });
  await page.getByLabel('Start date').fill(today());
  await page.getByRole('button', { name: 'Save training phase' }).click();
  // The offer lands below the form just closed, so a phone has to bring all of it into view.
  await expect(page.getByRole('button', { name: 'Start focus block' })).toBeInViewport({ ratio: 1 });
  await page.getByRole('button', { name: 'Start focus block' }).click();
  await page.getByRole('link', { name: 'See it on Focus work' }).click();
  await expect(page.getByRole('button', { name: /^Power Quarterly/, expanded: true })).toBeVisible();
  await expect(card(page)).toHaveCount(0);
});
