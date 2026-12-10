import { expect, test, type Locator, type Page } from '@playwright/test';

// The phone-width layout problems of #1872, at the width they were found.
test.use({ viewport: { width: 375, height: 812 } });

type Box = { x: number; y: number; width: number; height: number };

/**
 * One rectangle around each element's rendered text, which can be wider than its own box. One
 * each, because the two lines of a wrapped label overlap each other by a pixel or two.
 */
function textBoxes(locator: Locator): Promise<Box[]> {
  return locator.evaluateAll((elements) =>
    elements.map((element) => {
      const range = document.createRange();
      range.selectNodeContents(element);
      const { x, y, width, height } = range.getBoundingClientRect();
      return { x, y, width, height };
    }),
  );
}

const overlaps = (a: Box, b: Box) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

const pageWidth = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth);

test('History keeps its tabs on screen and marks the link in its intro', async ({ page }) => {
  await page.goto('/history');
  await expect(page.getByRole('tab', { name: 'Measurements' })).toBeInViewport({ ratio: 1 });
  expect(await pageWidth(page)).toBe(375);
  // The Measurements form, with a limb split into sides, fits too (#1866).
  await page.getByRole('tab', { name: 'Measurements' }).click();
  await page.getByRole('button', { name: 'Upper arm: add other side' }).click();
  await expect(page.getByRole('spinbutton', { name: 'Upper arm, right (in)' })).toBeVisible();
  expect(await pageWidth(page)).toBe(375);
  await page.getByRole('tab', { name: 'Lift History' }).click();
  await expect(page.getByRole('link', { name: 'Record a non-cycle workout' })).toHaveCSS(
    'text-decoration-line',
    'underline',
  );
});

test('the header shows every destination in two rows of links', async ({ page }) => {
  await page.goto('/history');
  const nav = page.getByRole('navigation', { name: 'Primary' });
  const tops = await nav.getByRole('link').evaluateAll((links) => links.map((l) => l.getBoundingClientRect().top));
  expect(tops).toHaveLength(7);
  expect(new Set(tops).size).toBe(2);
  // The signed-in avatar floats from 16px to 44px down the right edge (SignedInUserButton).
  // It isn't rendered under dev auth, so its space is asserted rather than the button.
  expect(Math.min(...tops)).toBeGreaterThanOrEqual(44);
});

test('the calendar’s month names and Today label do not collide', async ({ page }) => {
  // A day whose window holds a January, the one month labelled with its year.
  await page.clock.setFixedTime(new Date('2026-12-08T12:00:00'));
  await page.goto('/calendar');
  const today = page.getByText('Today', { exact: true }).first();
  await expect(today).toBeVisible();
  const months = page.getByText(/^(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)( ’\d\d)?$/);
  await expect(months.filter({ hasText: 'Jan ’27' })).toBeVisible();
  const boxes = [...(await textBoxes(months)), ...(await textBoxes(today))];
  const collisions = boxes.flatMap((a, i) => boxes.slice(i + 1).filter((b) => overlaps(a, b)));
  expect(collisions).toEqual([]);
});

test('Settings lines its side margins up with the header', async ({ page }) => {
  await page.goto('/settings');
  const brand = await page.getByRole('link', { name: 'Lifting Logbook' }).boundingBox();
  const heading = await page.getByRole('heading', { level: 1, name: 'Settings' }).boundingBox();
  const card = await page.getByRole('link', { name: /^Training Maxes View/ }).boundingBox();
  expect(brand?.x).toBe(16);
  expect(heading?.x).toBe(16);
  expect((card?.x ?? 0) + (card?.width ?? 0)).toBe(375 - 16);
});

test('Supplements puts the add button below the Pending toggle', async ({ page }) => {
  await page.goto('/supplements');
  const toggle = await page.getByRole('button', { name: /Pending · / }).boundingBox();
  const add = await page.getByRole('button', { name: '+ Add a pending item' }).boundingBox();
  expect(add?.y).toBeGreaterThanOrEqual((toggle?.y ?? Infinity) + (toggle?.height ?? 0));
});

test('Programs says what a program is before it describes focus work', async ({ page }) => {
  await page.goto('/programs');
  await expect(page.getByText('A program sets your lifts, sets and reps.')).toBeVisible();
});

test('the add-supplement dialog fits the screen without scrolling sideways', async ({ page }) => {
  await page.goto('/supplements');
  await page.getByRole('button', { name: '+ Add a pending item' }).click();
  const dialog = page.getByRole('dialog');
  // A link row and a second dose row are the widest the form gets.
  await dialog.getByRole('button', { name: '+ Add link' }).click();
  await dialog.getByRole('button', { name: '+ Add another time' }).click();
  const { scrollWidth, clientWidth } = await dialog.evaluate((d) => ({
    scrollWidth: d.scrollWidth,
    clientWidth: d.clientWidth,
  }));
  expect(scrollWidth).toBeLessThanOrEqual(clientWidth);
});

test('History keeps the lift on screen when the table is scrolled to its end', async ({ page }) => {
  await page.goto('/history');
  const table = page.getByRole('table');
  await table.evaluate((t) => t.parentElement?.scrollTo({ left: t.scrollWidth }));
  await expect(table.getByRole('columnheader', { name: 'Lift' })).toBeInViewport({ ratio: 1 });
});

test('Training Max History keeps each date on one line', async ({ page }) => {
  await page.goto('/settings/training-maxes');
  const history = page.locator('section', { has: page.getByRole('heading', { name: 'Training Max History' }) });
  const dates = history.getByRole('cell', { name: /^\d{4}-\d{2}-\d{2}$/ });
  await expect(dates.first()).toBeVisible();
  // One line of text is under twice the font size tall; two lines are well over it (#1889).
  const heights = await dates.evaluateAll((cells) =>
    cells.map((cell) => {
      const range = document.createRange();
      range.selectNodeContents(cell);
      return range.getBoundingClientRect().height / parseFloat(getComputedStyle(cell).fontSize);
    }),
  );
  expect(heights.length).toBeGreaterThan(0);
  for (const ratio of heights) expect(ratio).toBeLessThan(2);
  // The wider table scrolls inside its own box; the page itself stays within the phone (#1888).
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
});

// Pages that scrolled sideways at this width (#1888).
for (const path of ['/settings/progression', '/macrocycle/1/program']) {
  test(`${path} fits the screen without scrolling sideways`, async ({ page }) => {
    await page.goto(path);
    await expect(page.getByRole('heading').first()).toBeVisible();
    expect(await pageWidth(page)).toBeLessThanOrEqual(375);
  });
}

for (const path of ['/settings/units', '/settings/data']) {
  test(`${path} leaves space between its heading and text`, async ({ page }) => {
    await page.goto(path);
    const heading = page.getByRole('heading', { level: 2 }).first();
    const top = await heading.boundingBox();
    const next = await heading.locator('xpath=following-sibling::*[1]').boundingBox();
    expect((next?.y ?? 0) - ((top?.y ?? 0) + (top?.height ?? 0))).toBeGreaterThanOrEqual(8);
  });
}
