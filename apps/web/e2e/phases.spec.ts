import { test, expect, type Locator, type Page } from '@playwright/test';

// Mock API base. Host pinned to 127.0.0.1 (not localhost): IPv4-only dev servers + Windows
// localhost -> ::1 (#741). The PORT is injected per-run by playwright.config.ts so concurrent
// worktree runs don't collide (#746); the literal is a fallback for a bare `playwright test`.
const MOCK_API = process.env.PLAYWRIGHT_MOCK_API_URL ?? 'http://127.0.0.1:3004';

// Diet and training phases in Settings → Phases (#1563). The mock API keeps the stretches it is
// sent and applies the API's overlap and auto-end rules, so a reload shows what the page did.

test.beforeEach(async ({ request }) => {
  await request.get(`${MOCK_API}/__reset`);
});

const section = (page: Page, heading: string): Locator =>
  page.locator('section', { has: page.getByRole('heading', { level: 2, name: heading }) });

test('reaches Phases from Settings, adds a cut then a bulk, and fixes the bulk’s end date', async ({ page }) => {
  await page.goto('/settings');
  await page.getByRole('navigation', { name: 'Settings sections' }).getByRole('link', { name: 'Phases' }).click();
  await expect(page).toHaveURL(/\/settings\/phases$/);

  const diet = section(page, 'Diet phase');
  await expect(section(page, 'Training phase').getByText('No training phases yet.')).toBeVisible();

  await diet.getByRole('button', { name: 'Add diet phase' }).click();
  await diet.getByRole('combobox', { name: 'Diet phase' }).selectOption({ label: 'Cut' });
  await diet.getByLabel('Start date').fill('2026-01-05');
  await diet.getByRole('button', { name: 'Save diet phase' }).click();
  const list = diet.getByRole('list', { name: 'Your diet phases' });
  await expect(list.getByText('Jan 5, 2026 onward')).toBeVisible();

  // A bulk from April ends the open cut the day before.
  await diet.getByRole('button', { name: 'Add diet phase' }).click();
  await diet.getByRole('combobox', { name: 'Diet phase' }).selectOption({ label: 'Bulk' });
  await diet.getByLabel('Start date').fill('2026-04-01');
  await diet.getByRole('button', { name: 'Save diet phase' }).click();
  await expect(diet.getByRole('status')).toHaveText('Saved Bulk, Apr 1, 2026 onward. Cut now ends Mar 31, 2026.');

  await page.reload();
  await expect(list.getByText('Jan 5, 2026 to Mar 31, 2026')).toBeVisible();

  // An edit that would overlap the cut is refused, naming the cut as the list does.
  await diet.getByRole('button', { name: 'Edit Bulk, Apr 1, 2026 onward' }).click();
  await diet.getByLabel('Start date').fill('2026-03-01');
  await diet.getByRole('button', { name: 'Save diet phase' }).click();
  await expect(diet.getByRole('alert')).toHaveText(
    'This overlaps Cut, Jan 5, 2026 to Mar 31, 2026. Change the dates, or edit that one first.',
  );

  await diet.getByLabel('Start date').fill('2026-04-01');
  await diet.getByLabel(/End date/).fill('2026-06-30');
  await diet.getByRole('button', { name: 'Save diet phase' }).click();
  await expect(list.getByText('Apr 1, 2026 to Jun 30, 2026')).toBeVisible();

  await diet.getByRole('button', { name: 'Delete Bulk, Apr 1, 2026 to Jun 30, 2026' }).click();
  await diet.getByRole('button', { name: 'Yes, delete Bulk, Apr 1, 2026 to Jun 30, 2026' }).click();
  await expect(list.getByRole('listitem')).toHaveCount(1);
  await expect(diet.getByRole('button', { name: 'Add diet phase' })).toBeFocused();
});
