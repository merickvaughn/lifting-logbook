import { test, expect, type Locator, type Page } from './fixtures';

// Where keyboard focus goes when a link leads to another page (#2513).

// Mock API base; see settings-buttons.spec.ts for why it is 127.0.0.1 (#741, #746).
const MOCK_API = process.env.PLAYWRIGHT_MOCK_API_URL ?? 'http://127.0.0.1:3004';
const DETAILS = '/macrocycle/1/workout/1/detail';

const SIZES = [
  { name: 'desktop', width: 1280, height: 800 },
  { name: 'phone', width: 375, height: 812 },
];

test.beforeEach(async ({ request }) => {
  await request.get(`${MOCK_API}/__reset`);
});

/** Follows `link` with the keyboard, in the same document: a full load would lose focus anyway. */
async function follow(page: Page, link: Locator, url: RegExp) {
  await expect
    .poll(() => link.evaluate((el) => Object.keys(el).some((key) => key.startsWith('__reactProps'))))
    .toBe(true);
  await page.evaluate(() => {
    document.body.dataset.sameDocument = 'true';
  });
  await link.focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(url);
  await expect(page.locator('body')).toHaveAttribute('data-same-document', 'true');
}

for (const size of SIZES) {
  test(`at ${size.name} size, focus moves into the page a link opens, and stays there on Back`, async ({ page }) => {
    await page.setViewportSize({ width: size.width, height: size.height });
    await page.goto(DETAILS);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    // Loading a page directly moves no focus.
    await expect(page.locator('body')).toBeFocused();

    await follow(page, page.getByRole('link', { name: 'Start Logging (untimed)' }), /\/workout\/1$/);
    await expect(page.getByRole('main')).toBeFocused();
    // The next Tab reaches the page's own content, past the header.
    await page.keyboard.press('Tab');
    await expect(page.getByRole('main').locator(':focus')).toHaveCount(1);

    await page.goBack();
    await expect(page).toHaveURL(new RegExp(`${DETAILS}$`));
    await expect(page.getByRole('main')).toBeFocused();
  });
}

test('focus moves into the workout from the workout-in-progress bar', async ({ page }) => {
  await page.goto(DETAILS);
  await page.getByRole('button', { name: '▶ Start timed workout' }).click();
  await expect(page.getByRole('button', { name: 'Expand timer' })).toBeVisible();
  await page.goto('/history');
  const bar = page.getByRole('navigation', { name: 'Workout in progress' });
  await expect(bar).toBeVisible();

  await follow(page, bar.getByRole('link'), new RegExp(`${DETAILS}$`));
  await expect(bar).toBeHidden();
  await expect(page.getByRole('main')).toBeFocused();
});

test('a header link keeps focus, and one in the phone menu gives it to the page', async ({ page }) => {
  await page.goto('/history');
  const header = page.getByRole('navigation', { name: 'Primary' });
  const glossary = header.getByRole('link', { name: 'Glossary' });
  await follow(page, glossary, /\/glossary$/);
  await expect(glossary).toBeFocused();

  // The menu closes as its link is followed, which takes the link off the screen.
  await page.setViewportSize({ width: 375, height: 812 });
  await page.getByRole('button', { name: 'Menu' }).click();
  await follow(page, header.getByRole('link', { name: 'Programs' }), /\/programs$/);
  await expect(page.getByRole('main')).toBeFocused();
});

test('a link to a place in a page moves focus to that place', async ({ page }) => {
  await page.goto('/macrocycle/1/workout/1');
  const more = page.getByRole('link', { name: 'More in the Glossary' });
  await expect(async () => {
    await page.getByRole('button', { name: 'AMRAP, as many reps as possible' }).first().click();
    await expect(more).toBeVisible({ timeout: 1000 });
  }).toPass();
  await follow(page, more, /\/glossary#amrap$/);
  await expect(page.locator('#amrap')).toBeFocused();
  await expect(page.locator('#amrap')).toBeInViewport();
});
