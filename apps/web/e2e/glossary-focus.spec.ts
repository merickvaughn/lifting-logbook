import { test, expect } from './fixtures';

// #2414: a link to a Glossary term takes keyboard focus to the term's entry, not only the tint. In a
// browser, since it depends on the router's navigation.

// Mock API base. Host pinned to 127.0.0.1 (not localhost): IPv4-only dev servers + Windows
// localhost -> ::1 (#741). The PORT is injected per-run by playwright.config.ts (#746).
const MOCK_API = process.env.PLAYWRIGHT_MOCK_API_URL ?? 'http://127.0.0.1:3004';

test.beforeEach(async ({ request }) => {
  await request.get(`${MOCK_API}/__reset`);
});

test('a link to a term focuses its entry, and the entries add no tab stops', async ({ page }) => {
  await page.goto('/macrocycle/1');
  await page.getByRole('link', { name: 'What does “Macrocycle” mean?' }).press('Enter');
  await expect(page).toHaveURL(/\/glossary#macrocycle$/);
  await expect(page.locator('#macrocycle')).toBeFocused();
  await expect(page.locator('#macrocycle')).toBeInViewport();

  // Every stop from the top of the page to its end.
  await page.goto('/glossary');
  await expect(page.locator('#macrocycle')).toBeVisible();
  const stops = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('main *')].filter((el) => el.tabIndex >= 0).map((el) => el.tagName),
  );
  expect(stops.filter((tag) => tag !== 'A' && tag !== 'BUTTON')).toEqual([]);

  // And by keyboard: from an entry, Tab doesn't stop at the next one.
  await page.locator('#macrocycle').focus();
  await page.keyboard.press('Tab');
  const entryFocused = await page.evaluate(() => document.activeElement?.matches('main div[id]') ?? false);
  expect(entryFocused).toBe(false);
});
