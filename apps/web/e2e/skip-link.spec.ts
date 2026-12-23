import AxeBuilder from '@axe-core/playwright';
import { test, expect, type Page } from './fixtures';

// "Skip to main content" (#2252, WCAG 2.2 SC 2.4.1): the first Tab on a page focuses it, and
// Enter on it moves focus past the header into <main>.

// Mock API base; see settings-buttons.spec.ts for why it is 127.0.0.1 (#741, #746).
const MOCK_API = process.env.PLAYWRIGHT_MOCK_API_URL ?? 'http://127.0.0.1:3004';

test.beforeEach(async ({ request }) => {
  await request.get(`${MOCK_API}/__reset`);
});

const PAGES = [
  { route: '/history', heading: 'Lift History' },
  { route: '/non-cycle/new', heading: 'New non-cycle workout' },
];

const SIZES = [
  { name: 'desktop', width: 1280, height: 800 },
  { name: 'phone', width: 390, height: 844 },
];

// axe reads the link's href: its target must exist, and then the link needs no landmark (#2573).
for (const size of SIZES) {
  test(`at ${size.name} size, axe finds the skip link's target and no region violation for it`, async ({ page }) => {
    await page.setViewportSize({ width: size.width, height: size.height });
    await page.goto('/programs/focus', { timeout: 90_000 });
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();

    const results = await new AxeBuilder({ page }).withRules(['skip-link', 'region']).analyze();

    expect(results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual([]);
    // The rule ran on the link, so an empty list means it passed.
    expect(results.passes.map((v) => v.id)).toContain('skip-link');
  });
}

/** Waits until React has hydrated the link, so Enter runs its handler. */
async function waitForHydratedSkipLink(page: Page) {
  await page.waitForFunction(() =>
    Array.from(document.querySelectorAll('a')).some(
      (a) =>
        a.textContent === 'Skip to main content' &&
        Object.keys(a).some((key) => key.startsWith('__reactProps')),
    ),
  );
}

for (const size of SIZES) {
  for (const { route, heading } of PAGES) {
    // spec: quality-19
    test(`on ${route} at ${size.name} size, the first Tab shows the skip link and Enter moves into <main>`, async ({
      page,
    }) => {
      await page.setViewportSize({ width: size.width, height: size.height });
      await page.goto(route);
      await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
      const skipLink = page.getByRole('link', { name: 'Skip to main content' });
      // Hidden until focused: it sits above the top of the viewport.
      await expect(skipLink).not.toBeInViewport();
      await waitForHydratedSkipLink(page);

      await page.keyboard.press('Tab');

      await expect(skipLink).toBeFocused();
      await expect(skipLink).toBeInViewport();

      await page.keyboard.press('Enter');

      const main = page.getByRole('main');
      await expect(main).toBeFocused();
      await expect(skipLink).not.toBeInViewport();
      // The page stays put, so the sticky header doesn't cover the page's title.
      expect(await page.evaluate(() => window.scrollY)).toBe(0);
      // The next Tab reaches the page's own content, not the header.
      await page.keyboard.press('Tab');
      expect(await main.evaluate((el) => el.contains(document.activeElement) && el !== document.activeElement)).toBe(
        true,
      );
    });
  }
}
