import { test, expect, expectHydrated, type Page } from './fixtures';

// Mock API base. Host pinned to 127.0.0.1 (not localhost): IPv4-only dev servers + Windows
// localhost -> ::1 (#741). The PORT is injected per-run by playwright.config.ts (#746).
const MOCK_API = process.env.PLAYWRIGHT_MOCK_API_URL ?? 'http://127.0.0.1:3004';

// spec: requirement-332
// Logging a lift's last set moves the logger on to the next lift, as Next does (#3393).

test.beforeEach(async ({ request }) => {
  await request.get(`${MOCK_API}/__reset`);
});

const heading = (page: Page) => page.locator('[data-position-heading]');

test('logging every set of the first lift shows the next lift, and says so', async ({ page }) => {
  await page.goto('/macrocycle/1/workout/1');
  const next = page.getByRole('button', { name: /^Next: / });
  const second = (await next.getAttribute('aria-label'))?.replace(/^Next: /, '') ?? '';
  expect(second).not.toBe('');
  const first = (await heading(page).textContent()) ?? '';
  const sets = page.getByRole('region', { name: 'Working sets' });
  const log = sets.getByRole('button', { name: /^Log set \d+$/ });
  await expectHydrated(log.first());

  // Log the first lift's sets in order, until the logger leaves it.
  for (let i = 0; i < 10 && (await heading(page).textContent()) === first; i++) {
    const name = (await log.first().getAttribute('aria-label')) ?? '';
    await log.first().click();
    await expect(sets.getByRole('button', { name: name.replace(/^Log/, 'Edit') }).or(heading(page).filter({ hasText: second }))).toBeVisible();
  }

  await expect(heading(page)).toHaveText(second);
  await expect(heading(page)).toBeFocused();
  await expect(page.getByText(`Next: ${second}.`)).toBeAttached();
  await expect(page.getByRole('button', { name: `Go to ${second}` })).toHaveAttribute('aria-current', 'true');
});
