import { expect, test } from './fixtures';

const MOCK_API = process.env.PLAYWRIGHT_MOCK_API_URL ?? 'http://127.0.0.1:3004';

// #2726: the lifter adds a mesocycle to the macrocycle in progress from its dashboard, and the
// dashboard then lists five mesocycles' weeks.
test('lengthens the running macrocycle from its dashboard', async ({ page, request }) => {
  await request.get(`${MOCK_API}/__reset`);
  await page.goto('/macrocycle/1');

  const card = page.getByRole('region', { name: 'Length' });
  await expect(card).toContainText('Macrocycle 1 runs 4 mesocycles (12 weeks)');
  await card.getByRole('button', { name: 'Change length…' }).click();

  await expect(page.getByRole('heading', { name: 'Change the length of Macrocycle 1' })).toBeFocused();
  await page.getByLabel('Mesocycles').fill('5');
  await expect(page.getByText(/^15 weeks, last workout/)).toBeVisible();
  await page.getByRole('button', { name: 'Save length' }).click();

  await expect(page.getByRole('status').filter({ hasText: 'now runs 5 mesocycles (15 weeks)' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Week 15' })).toBeVisible();
});
