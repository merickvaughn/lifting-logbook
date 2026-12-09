import { expect, test } from '@playwright/test';

const MOCK_API = process.env.PLAYWRIGHT_MOCK_API_URL ?? 'http://127.0.0.1:3004';

// #1862: the dashboard ends the current macrocycle and starts the next one.
test('starts the next macrocycle and shows the recalculated training maxes', async ({ page, request }) => {
  await request.get(`${MOCK_API}/__reset`);
  await page.goto('/macrocycle/1');

  await page.getByRole('button', { name: 'Start next macrocycle…' }).click();
  await page.getByRole('button', { name: 'End Macrocycle 1 and start the next' }).click();

  await expect(page.getByRole('heading', { name: 'Macrocycle 2 has started' })).toBeVisible();
  const squat = page.getByRole('row', { name: /squat/i }).first();
  await expect(squat.getByRole('cell')).toHaveText(['300 lbs', '310 lbs']);

  await page.getByRole('link', { name: 'Go to Macrocycle 2' }).click();
  await expect(page.getByRole('heading', { name: 'Macrocycle 2', exact: true })).toBeVisible();
});
