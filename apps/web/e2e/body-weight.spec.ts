import { test, expect } from '@playwright/test';

// History's Body weight tab (#1629): the lifter's weigh-ins, to add, correct or delete one.

// Mock API base. Host pinned to 127.0.0.1 (not localhost): IPv4-only dev servers + Windows
// localhost -> ::1 (#741). The PORT is injected per-run by playwright.config.ts (#746).
const MOCK_API = process.env.PLAYWRIGHT_MOCK_API_URL ?? 'http://127.0.0.1:3004';

test.beforeEach(async ({ request }) => {
  await request.get(`${MOCK_API}/__reset`);
});

test('adds, edits and deletes a weigh-in on the Body weight tab', async ({ page }) => {
  await page.goto('/history');
  await page.getByRole('tab', { name: 'Body weight' }).click();
  await expect(page.getByRole('tab', { name: 'Body weight' })).toHaveAttribute('aria-selected', 'true');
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
  await expect(page.getByRole('img', { name: /^Body weight from 2026-12-01 to 2026-12-01/ })).toBeVisible();

  await page.getByRole('button', { name: 'Edit weigh-in of 2026-12-01' }).click();
  await page.getByLabel('Weight on 2026-12-01 (lbs)', { exact: true }).fill('180.6');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(list.getByRole('row', { name: /2026-12-01 180\.6 lbs/ })).toBeVisible();

  await page.getByRole('button', { name: 'Delete weigh-in of 2026-12-01' }).click();
  await page.getByRole('button', { name: 'Confirm deleting the weigh-in of 2026-12-01' }).click();
  await expect(page.getByText('No weigh-ins yet.')).toBeVisible();
});
