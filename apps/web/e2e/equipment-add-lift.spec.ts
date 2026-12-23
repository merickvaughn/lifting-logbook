import AxeBuilder from '@axe-core/playwright';
import { expect, test, type APIRequestContext, type Page } from './fixtures';

// The Add Lift list lists the lifts the lifter's equipment can do first, and says what the rest
// need (#2289). Host pinned to 127.0.0.1 (#741); the port is per run (#746).
const MOCK_API = process.env.PLAYWRIGHT_MOCK_API_URL ?? 'http://127.0.0.1:3004';
const PICK = '/macrocycle/1/workout/1/detail/manage-lifts/pick?action=add';
const CATALOG = ['Arnold Press', 'Back Squat', 'Lat Pulldown', 'Push-up'];

async function axe(page: Page) {
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
  expect(results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual([]);
}

async function reset(request: APIRequestContext) {
  await request.get(`${MOCK_API}/__reset?${CATALOG.map((name) => `lifts=${encodeURIComponent(name)}`).join('&')}`);
}

const offered = (page: Page) => page.getByRole('list').getByRole('button').allInnerTexts();

test('no saved equipment: every lift as it comes, with no label', async ({ page, request }) => {
  await reset(request);
  await page.goto(PICK);
  await expect(page.getByRole('button', { name: 'Arnold Press', exact: true })).toBeVisible();
  expect(await offered(page)).toEqual(CATALOG);
  await expect(page.getByText(/^Needs /)).toHaveCount(0);
});

// spec: quality-13
test('saved equipment: the lifts it can do first, the rest labelled', async ({ page, request }) => {
  await reset(request);
  await page.goto('/settings/equipment');
  await page.getByRole('radio', { name: 'Only what I tick' }).check();
  for (const name of ['Barbell and plates', 'Squat or power rack']) await page.getByRole('checkbox', { name, exact: true }).check();
  await page.getByRole('button', { name: 'Save equipment' }).click();
  await expect(page.getByText(/^Saved: \d+ items?\./)).toBeVisible();
  await page.goto(PICK);
  await expect(page.getByText('Needs dumbbells.')).toBeVisible();
  expect((await offered(page)).map((text) => text.replace(/\s+/g, ' ').trim())).toEqual([
    'Back Squat',
    'Push-up',
    'Arnold Press Needs dumbbells.',
    'Lat Pulldown Needs a cable stack or a lat pulldown machine.',
  ]);
  await axe(page);
});

test('picking a lift goes back to Manage Lifts, which says it was added (#2555)', async ({ page, request }) => {
  await reset(request);
  await page.goto(PICK);
  await page.getByRole('button', { name: 'Push-up', exact: true }).click();
  await page.waitForURL(/\/detail\/manage-lifts(\?|$)/);
  const status = page.getByRole('status').filter({ hasText: 'Added Push-up.' });
  await expect(status).toBeVisible();
  await expect(status).toBeFocused();
});
