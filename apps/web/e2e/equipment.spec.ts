import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from './fixtures';

// Settings > Equipment and the onboarding step (#2287). Host pinned to 127.0.0.1 (#741); the port is
// per run (#746).
const MOCK_API = process.env.PLAYWRIGHT_MOCK_API_URL ?? 'http://127.0.0.1:3004';

async function axe(page: Page) {
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
  expect(results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual([]);
}

const everything = (page: Page) => page.getByRole('radio', { name: 'I have everything' });
const some = (page: Page) => page.getByRole('radio', { name: 'Only what I tick' });
const item = (page: Page, name: string) => page.getByRole('checkbox', { name, exact: true });

// spec: quality-13
test('Settings: ticks are saved, an empty list stays apart from having everything, and it can be cleared', async ({ page, request }) => {
  await request.get(`${MOCK_API}/__reset`);
  await page.goto('/settings/equipment');
  await expect(everything(page)).toBeChecked();

  await some(page).check();
  await item(page, 'Dumbbells').check();
  await axe(page);
  await page.getByRole('button', { name: 'Save equipment' }).click();
  await expect(page.getByText('Saved: 1 item.')).toBeVisible();

  await page.reload();
  await expect(item(page, 'Dumbbells')).toBeChecked();
  await item(page, 'Dumbbells').uncheck();
  await page.getByRole('button', { name: 'Save equipment' }).click();
  await expect(page.getByText('Saved: 0 items.')).toBeVisible();

  await page.reload();
  await expect(some(page)).toBeChecked();
  await everything(page).check();
  await page.getByRole('button', { name: 'Save equipment' }).click();
  await expect(page.getByText('Saved: you have everything.')).toBeVisible();

  await page.reload();
  await expect(everything(page)).toBeChecked();
});

// #2534: by links alone, the dashboard leads to Equipment, and a save leads to the marked lifts.
test('the dashboard leads to Equipment, and a save to the program lifts it marks', async ({ page, request }) => {
  await request.get(`${MOCK_API}/__reset`);
  await page.goto('/macrocycle');
  await page.getByRole('link', { name: /Current Program/ }).click();
  await expect(page).toHaveURL(/\/macrocycle\/\d+\/program$/);
  await page.getByRole('link', { name: 'Set your equipment' }).click();
  await expect(page).toHaveURL(/\/settings\/equipment$/);

  await some(page).check();
  await item(page, 'Dumbbells').check();
  await page.getByRole('button', { name: 'Save equipment' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Saved: 1 item.' })).toContainText(/in your program needs? equipment you don’t have/);
  await page.getByRole('link', { name: 'See them marked, with swaps' }).click();
  await expect(page).toHaveURL(/\/macrocycle\/\d+\/program$/);
  await expect(page.getByText(/^Needs /).first()).toBeVisible();
  // A list is saved now, so the page no longer asks for one.
  await expect(page.getByRole('link', { name: 'Set your equipment' })).toHaveCount(0);
});

// Next.js reuses its copy of a page on Back, so without a refresh the form reopened on the old list.
test('Settings: Back reopens the form on the list just saved', async ({ page, request }) => {
  await request.get(`${MOCK_API}/__reset`);
  await page.goto('/settings/equipment');
  await some(page).check();
  await item(page, 'Dumbbells').check();
  await page.getByRole('button', { name: 'Save equipment' }).click();
  await expect(page.getByText('Saved: 1 item.')).toBeVisible();
  await page.getByRole('link', { name: 'What does “Equipment” mean?' }).click();
  await expect(page).toHaveURL(/\/glossary/);
  await page.goBack();
  await expect(item(page, 'Dumbbells')).toBeChecked();
});

// spec: quality-13
test('onboarding: the equipment step saves the list and goes on to the program', async ({ page, request }) => {
  await request.get(`${MOCK_API}/__reset?noCurrentMacrocycle=true&noTrainingMaxes=true`);
  await page.goto('/onboarding');
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await some(page).check();
  await item(page, 'Pull-up bar').check();
  await axe(page);
  await page.getByRole('button', { name: 'Save and continue' }).click();
  await expect(page.getByRole('tab', { name: 'Intermediate' })).toBeVisible();

  await page.goto('/settings/equipment');
  await expect(item(page, 'Pull-up bar')).toBeChecked();
});
