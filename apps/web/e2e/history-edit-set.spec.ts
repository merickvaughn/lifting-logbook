import { test, expect } from '@playwright/test';

// Correcting a set logged in an earlier macrocycle from History → Lift History (#1995).

// Mock API base. Host pinned to 127.0.0.1 (not localhost): IPv4-only dev servers + Windows
// localhost -> ::1 (#741). The PORT is injected per-run by playwright.config.ts (#746).
const MOCK_API = process.env.PLAYWRIGHT_MOCK_API_URL ?? 'http://127.0.0.1:3004';

test('edits a past set and shows the new value after a reload', async ({ page, request }) => {
  // Macrocycle 1 is legacy history, so its sets can be changed.
  await request.get(`${MOCK_API}/__reset?withLegacyHistory=true`);
  await page.goto('/history');

  await page.getByRole('button', { name: 'Edit Deadlift set of 2025-01-06', exact: true }).click();
  const form = page.getByRole('form', { name: 'Edit Deadlift set of 2025-01-06', exact: true });
  await form.getByLabel('Weight (lbs)').fill('240');
  await form.getByLabel('Reps').fill('3');

  const patch = page.waitForRequest((req) => req.method() === 'PATCH' && req.url().includes('/lift-records/r2'));
  await form.getByRole('button', { name: 'Save' }).click();
  const sent = await patch;
  expect(sent.postDataJSON()).toEqual({ weight: 240, reps: 3, notes: '' });
  expect(sent.headers()['x-macrocycle-id']).toBe('mc-1');
  await expect(form).toBeHidden();

  await page.reload();
  await expect(page.getByRole('cell', { name: '240 lbs × 3' })).toBeVisible();
});

test('deletes a past set after a confirm, and it stays gone after a reload (#2158)', async ({ page, request }) => {
  await request.get(`${MOCK_API}/__reset?withLegacyHistory=true`);
  await page.goto('/history');

  await page.getByRole('button', { name: 'Edit Deadlift set of 2025-01-06', exact: true }).click();
  const form = page.getByRole('form', { name: 'Edit Deadlift set of 2025-01-06', exact: true });
  page.once('dialog', (dialog) => {
    expect(dialog.message()).toBe('Delete Deadlift set of 2025-01-06 (230 lbs × 5)? This can’t be undone.');
    void dialog.accept();
  });
  const del = page.waitForRequest((req) => req.method() === 'DELETE' && req.url().includes('/lift-records/r2'));
  await form.getByRole('button', { name: 'Delete Deadlift set of 2025-01-06', exact: true }).click();
  expect((await del).headers()['x-macrocycle-id']).toBe('mc-1');
  await expect(form).toBeHidden();
  await expect(page.getByRole('status').filter({ hasText: 'Set deleted.' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Edit Deadlift set of 2025-01-06', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Edit squat set of 2025-01-06', exact: true })).toBeFocused();

  await page.reload();
  // The day's other set is still listed; the deleted one isn't.
  await expect(page.getByRole('cell', { name: '195 lbs × 5' })).toBeVisible();
  await expect(page.getByRole('cell', { name: '230 lbs × 5' })).toHaveCount(0);
});

test('offers no Edit on a set in imported history', async ({ page, request }) => {
  await request.get(`${MOCK_API}/__reset`);
  await page.goto('/history');

  await expect(page.getByRole('cell', { name: '230 lbs × 5' })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Edit .* set of/ })).toHaveCount(0);
});
