import { test, expect } from '@playwright/test';

// History's Measurements tab (#1866): recording body measurements, a limb left and right, and a
// flat chest entry, then reading the latest values back after a reload.

// Mock API base. Host pinned to 127.0.0.1 (not localhost): IPv4-only dev servers + Windows
// localhost -> ::1 (#741). The PORT is injected per-run by playwright.config.ts (#746).
const MOCK_API = process.env.PLAYWRIGHT_MOCK_API_URL ?? 'http://127.0.0.1:3004';

test.beforeEach(async ({ request }) => {
  await request.get(`${MOCK_API}/__reset`);
});

test('records measurements and shows the latest values after a reload', async ({ page }) => {
  await page.goto('/history');
  await page.getByRole('tab', { name: 'Measurements' }).click();
  await expect(page.getByText('No measurements yet.')).toBeVisible();

  const form = page.getByRole('form', { name: 'Record measurements' });
  await form.getByLabel('Measurement date').fill('2026-12-01');
  await form.getByRole('group', { name: 'Chest: around or flat' }).getByRole('button', { name: 'Flat' }).click();
  await form.getByRole('spinbutton', { name: 'Chest (in, flat)' }).fill('20');
  await expect(form.getByText('Flat 20 in → saves 40 in around')).toBeVisible();
  await form.getByRole('button', { name: 'Upper arm: add other side' }).click();
  await form.getByRole('spinbutton', { name: 'Upper arm, left (in)' }).fill('15');
  await form.getByRole('spinbutton', { name: 'Upper arm, right (in)' }).fill('14.5');

  const putRequest = page.waitForRequest((req) => req.method() === 'PUT' && req.url().endsWith('/measurements/2026-12-01'));
  await form.getByRole('button', { name: 'Save measurements' }).click();
  expect((await putRequest).postDataJSON()).toEqual({
    values: [
      { kind: 'chest', side: 'none', value: 40, unit: 'in' },
      { kind: 'upper_arm', side: 'left', value: 15, unit: 'in' },
      { kind: 'upper_arm', side: 'right', value: 14.5, unit: 'in' },
    ],
  });
  await expect(form.getByText('Saved 3 measurements for 2026-12-01.')).toBeVisible();

  await page.reload();
  await page.getByRole('tab', { name: 'Measurements' }).click();
  const latest = page.getByRole('table', { name: 'Latest measurements' });
  await expect(latest.getByRole('row', { name: /Chest.*40 in 2026-12-01/ })).toBeVisible();
  await expect(latest.getByRole('row', { name: /Upper arm \(left\).*15 in 2026-12-01/ })).toBeVisible();
  await expect(latest.getByRole('row', { name: /Upper arm \(right\).*14\.5 in 2026-12-01/ })).toBeVisible();
});

test('deletes one side of a measurement after confirming, and it stays gone after a reload (#1999)', async ({ page }) => {
  await page.goto('/history');
  await page.getByRole('tab', { name: 'Measurements' }).click();
  const form = page.getByRole('form', { name: 'Record measurements' });
  await form.getByLabel('Measurement date').fill('2026-12-01');
  await form.getByRole('button', { name: 'Upper arm: add other side' }).click();
  await form.getByRole('spinbutton', { name: 'Upper arm, left (in)' }).fill('15');
  await form.getByRole('spinbutton', { name: 'Upper arm, right (in)' }).fill('14.5');
  await form.getByRole('button', { name: 'Save measurements' }).click();
  await expect(form.getByText('Saved 2 measurements for 2026-12-01.')).toBeVisible();

  await page.getByRole('button', { name: 'Delete Upper arm (left) of 2026-12-01' }).click();
  const deleteRequest = page.waitForRequest((req) => req.method() === 'DELETE');
  await page.getByRole('button', { name: 'Confirm delete: Upper arm (left) of 2026-12-01' }).click();
  expect((await deleteRequest).url()).toMatch(/\/measurements\/2026-12-01\/upper_arm\?side=left$/);

  const latest = page.getByRole('table', { name: 'Latest measurements' });
  await expect(latest.getByRole('row', { name: /Upper arm \(left\)/ })).toHaveCount(0);
  await page.reload();
  await page.getByRole('tab', { name: 'Measurements' }).click();
  await expect(latest.getByRole('row', { name: /Upper arm \(right\).*14\.5 in 2026-12-01/ })).toBeVisible();
  await expect(latest.getByRole('row', { name: /Upper arm \(left\)/ })).toHaveCount(0);
});
