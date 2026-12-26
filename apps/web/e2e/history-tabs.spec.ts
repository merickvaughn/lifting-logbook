import { test, expect } from './fixtures';

// History reopens on the tab the lifter was on (#2987): the address names the tab, so a reload,
// Back to the page and a link all show it, and switching tabs doesn't add history entries.

const MOCK_API = process.env.PLAYWRIGHT_MOCK_API_URL ?? 'http://127.0.0.1:3004';

test.beforeEach(async ({ request }) => {
  await request.get(`${MOCK_API}/__reset`);
});

test('a reload and Back to the page keep the chosen tab (#2987)', async ({ page }) => {
  const selected = (name: string) => expect(page.getByRole('tab', { name })).toHaveAttribute('aria-selected', 'true');

  await page.goto('/macrocycle');
  await page.goto('/history');
  await selected('Lift History');
  await page.getByRole('tab', { name: 'TM Timeline' }).click();
  await page.getByRole('tab', { name: 'Measurements' }).click();
  await expect(page).toHaveURL(/\/history\?tab=measurements$/);

  await page.reload();
  await selected('Measurements');
  await expect(page.getByRole('form', { name: 'Record measurements' })).toBeVisible();

  // Out to another page and Back: History is on the same tab.
  await page.getByRole('link', { name: 'See what your measurements show on the Physique page' }).click();
  await expect(page).toHaveURL(/\/physique/);
  await page.goBack();
  await expect(page).toHaveURL(/\/history\?tab=measurements$/);
  await selected('Measurements');

  // Tabs replace the entry, so Back leaves History for the page before it.
  await page.goBack();
  await expect(page).toHaveURL(/\/macrocycle/);
  await page.goForward();
  await selected('Measurements');
});

test('a link opens History on the tab it names (#2987)', async ({ page }) => {
  await page.goto('/history?tab=timeline');
  await expect(page.getByRole('tab', { name: 'TM Timeline' })).toHaveAttribute('aria-selected', 'true');
  await page.getByRole('tab', { name: 'Lift History' }).click();
  await expect(page).toHaveURL(/\/history$/);
});
