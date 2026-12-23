import AxeBuilder from '@axe-core/playwright';
import { expect, test, type APIRequestContext, type Page } from './fixtures';

// Lifts the lifter's equipment can't do, and swaps for them (#2288). Host pinned to 127.0.0.1
// (#741); the port is per run (#746).
const MOCK_API = process.env.PLAYWRIGHT_MOCK_API_URL ?? 'http://127.0.0.1:3004';
const DETAIL = '/macrocycle/1/workout/1/detail';

// spec: quality-13
async function axe(page: Page) {
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
  expect(results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual([]);
}

async function saveEquipment(page: Page, request: APIRequestContext, items: string[]) {
  await request.get(`${MOCK_API}/__reset`);
  await page.goto('/settings/equipment');
  await page.getByRole('radio', { name: 'Only what I tick' }).check();
  for (const name of items) await page.getByRole('checkbox', { name, exact: true }).check();
  await page.getByRole('button', { name: 'Save equipment' }).click();
  await expect(page.getByText(/^Saved: \d+ items?\./)).toBeVisible();
}

test('no saved equipment: no lift is marked', async ({ page, request }) => {
  await request.get(`${MOCK_API}/__reset`);
  await page.goto(DETAIL);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(page.getByText(/^needs /i)).toHaveCount(0);
});

test('a swap chosen on the workout page shows there, on the program page and in the logger, and can be undone', async ({
  page,
  request,
}) => {
  await saveEquipment(page, request, ['Dumbbells']);

  await page.goto(DETAIL);
  await page.getByRole('button', { name: 'Choose a swap for deadlift' }).click();
  await axe(page);
  await page.getByRole('button', { name: 'Reverse Lunge', exact: true }).click();
  await expect(page.locator('[data-equipment-slot]').getByText('Saved: Reverse Lunge takes deadlift’s place.')).toBeVisible();
  await expect(page.getByText(/^In place of deadlift, which needs/i)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Change swap for deadlift' })).toBeFocused();
  await axe(page);

  await page.goto('/macrocycle/1/program');
  await expect(page.getByText(/Your workouts use Reverse Lunge instead\./i)).toBeVisible();
  await axe(page);

  await page.goto('/macrocycle/1/workout/1');
  await page.getByRole('button', { name: 'Go to Reverse Lunge' }).click();
  await expect(page.getByText('In place of deadlift.')).toBeVisible();

  await page.goto('/macrocycle/1/program');
  await page.getByRole('button', { name: 'Change swap for deadlift' }).click();
  await page.getByRole('button', { name: 'Go back to deadlift' }).click();
  await expect(page.locator('[data-equipment-slot]').getByText('Saved: deadlift is back in your workouts.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Choose a swap for deadlift' })).toBeVisible();

  await page.goto(DETAIL);
  await expect(page.getByRole('button', { name: 'Choose a swap for deadlift' })).toBeVisible();
  await expect(page.getByText(/in place of/i)).toHaveCount(0);
});
