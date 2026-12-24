import { test, expect, type Page } from './fixtures';

// Mock API base; see settings-buttons.spec.ts for why it is 127.0.0.1 (#741, #746).
const MOCK_API = process.env.PLAYWRIGHT_MOCK_API_URL ?? 'http://127.0.0.1:3004';

const scrollY = (page: Page) => page.evaluate(() => window.scrollY);

const settingsLink = (page: Page) =>
  page.getByRole('navigation', { name: 'Primary' }).getByRole('link', { name: 'Settings' });

test.beforeEach(async ({ request }) => {
  await request.get(`${MOCK_API}/__reset`);
});

// Waits until hydration has committed. A click before it would load the next page as a new
// document, which starts at the top whether or not the bug is fixed. React tags the links with
// `__reactProps` while it is still hydrating, before the commit, and on a loaded machine the
// browser can put the scroll back to 0 in that gap, after the test has scrolled; the click then
// leaves from 0 and Back correctly returns to 0 (#2928). Next's router records its own history
// entry (`__NA`) in the hydration commit, after that reset.
async function waitForHydration(page: Page) {
  await page.waitForFunction(() => (window.history.state as { __NA?: boolean } | null)?.__NA === true);
}

async function scrollTo(page: Page, y: number) {
  await page.evaluate((top) => window.scrollTo(0, top), y);
  await expect.poll(() => scrollY(page)).toBe(y);
}

// Next keeps the scroll position when the new page's own content is already in view, and the
// Settings heading and section tabs sit above that content (#1881). 150px is shallow enough
// to leave that content in view.
test('opens Settings at the top, and Back and Forward keep each position', async ({ page }) => {
  // Short enough that both pages can scroll.
  await page.setViewportSize({ width: 1280, height: 500 });
  await page.goto('/macrocycle/1');
  const macrocycle = page.getByRole('heading', { name: 'Macrocycle 1' });
  const sections = page.getByRole('heading', { name: 'Sections' });
  await expect(macrocycle).toBeVisible();
  await waitForHydration(page);
  await page.evaluate(() => {
    document.body.dataset.sameDocument = 'true';
  });

  await scrollTo(page, 150);
  await settingsLink(page).click();
  await expect(sections).toBeVisible();
  await expect.poll(() => scrollY(page)).toBe(0);

  await scrollTo(page, 100);
  await page.goBack();
  await expect(macrocycle).toBeVisible();
  await expect.poll(() => scrollY(page)).toBe(150);

  // The browser restores this one itself; ScrollToTopOnNavigate.test.tsx covers that the
  // component stands aside, which a cached Forward like this can't show.
  await page.goForward();
  await expect(sections).toBeVisible();
  await expect.poll(() => scrollY(page)).toBe(100);

  // From inside Settings too, where the layout stays mounted.
  await page
    .getByRole('navigation', { name: 'Settings sections' })
    .getByRole('link', { name: 'Training Maxes' })
    .click();
  await expect(page).toHaveURL(/\/settings\/training-maxes$/);
  await expect.poll(() => scrollY(page)).toBe(0);
  await scrollTo(page, 150);
  await settingsLink(page).click();
  await expect(sections).toBeVisible();
  await expect.poll(() => scrollY(page)).toBe(0);
  await expect(page.locator('body')).toHaveAttribute('data-same-document', 'true');
});

// On a phone the sticky header was three rows tall, so a shallow scroll survived a nav click
// and the new page's heading sat under it (#1892). The links are now behind Menu (#2191).
test('on a phone, a nav destination opens at the top and Back restores the position', async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 700 });
  await page.goto('/macrocycle/1');
  await expect(page.getByRole('heading', { name: 'Macrocycle 1' })).toBeVisible();
  await waitForHydration(page);
  await page.evaluate(() => {
    document.body.dataset.sameDocument = 'true';
  });

  await scrollTo(page, 120);
  await page.getByRole('button', { name: 'Menu' }).click();
  await page
    .getByRole('navigation', { name: 'Primary' })
    .getByRole('link', { name: 'Glossary' })
    .click();
  await expect(page).toHaveURL(/\/glossary$/);
  await expect.poll(() => scrollY(page)).toBe(0);

  await page.goBack();
  await expect(page).toHaveURL(/\/macrocycle\/1$/);
  await expect.poll(() => scrollY(page)).toBe(120);
  await expect(page.locator('body')).toHaveAttribute('data-same-document', 'true');
});
