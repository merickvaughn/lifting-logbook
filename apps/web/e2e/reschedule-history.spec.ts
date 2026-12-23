import { test, expect } from './fixtures';

// Changing a logged workout's date moves its sets (#1997): after the reschedule, a reload of
// History → Lift History lists them on the new date. The API's own move, in one transaction with
// the date override, is tested in apps/api's reschedule-logged-sets e2e suites; the mock moves the
// sets as the API does.

// Mock API base. Host pinned to 127.0.0.1 (not localhost): IPv4-only dev servers + Windows
// localhost -> ::1 (#741). The PORT is injected per-run by playwright.config.ts (#746).
const MOCK_API = process.env.PLAYWRIGHT_MOCK_API_URL ?? 'http://127.0.0.1:3004';

// spec: use-case-3
test('lists a rescheduled workout’s sets on its new date after a reload', async ({ page, request }) => {
  // Macrocycle 1 is legacy history, so each set has an Edit button named with its date.
  await request.get(`${MOCK_API}/__reset?withLegacyHistory=true`);
  await page.goto('/history');
  await expect(page.getByRole('button', { name: 'Edit Deadlift set of 2025-01-06', exact: true })).toBeVisible();

  const res = await request.patch(`${MOCK_API}/v1/programs/5-3-1/macrocycles/1/workouts/1/reschedule`, {
    data: { newDate: '2025-01-08' },
  });
  expect(res.status()).toBe(204);

  await page.reload();
  await expect(page.getByRole('button', { name: 'Edit Deadlift set of 2025-01-08', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Edit Deadlift set of 2025-01-06', exact: true })).toHaveCount(0);
});
