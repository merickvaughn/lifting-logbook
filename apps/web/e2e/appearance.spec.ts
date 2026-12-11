import { expect, test, type Page } from '@playwright/test';

// Color mode (#1801): dark follows the device, and Settings → Appearance overrides it.

const html = (page: Page) => page.locator('html');

for (const { name, stored, theme } of [
  { name: 'nothing stored', stored: {}, theme: 'navy-dark' },
  { name: 'color-mode=light stored', stored: { 'color-mode': 'light' }, theme: 'navy' },
  { name: 'theme=iron stored', stored: { theme: 'iron' }, theme: 'iron-dark' },
]) {
  test(`on a dark device with ${name}, the page is ${theme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.addInitScript((entries) => {
      for (const [key, value] of Object.entries(entries)) localStorage.setItem(key, String(value));
    }, stored);
    await page.goto('/settings');
    await expect(html(page)).toHaveAttribute('data-theme', theme);
  });
}

// A new tab in the same browser shares the stored choice, so it opens in the chosen theme and
// keeps it once the page has loaded (#2120).
for (const { name, colorScheme, choose, accent, theme } of [
  { name: 'Dark', colorScheme: 'light', choose: 'Dark', accent: null, theme: 'navy-dark' },
  { name: 'Dark with iron', colorScheme: 'light', choose: 'Dark', accent: 'iron', theme: 'iron-dark' },
  { name: 'Light', colorScheme: 'dark', choose: 'Light', accent: null, theme: 'navy' },
  { name: 'Auto on a dark device', colorScheme: 'dark', choose: 'Auto', accent: null, theme: 'navy-dark' },
] as const) {
  test(`a new tab keeps ${name} after the page loads`, async ({ page, context }) => {
    await page.emulateMedia({ colorScheme });
    await page.goto('/settings/appearance');
    if (accent) {
      await page.evaluate((value) => localStorage.setItem('theme', value), accent);
    }
    await page.getByRole('radio', { name: choose, exact: true }).check();
    await expect(html(page)).toHaveAttribute('data-theme', theme);

    const tab = await context.newPage();
    await tab.emulateMedia({ colorScheme });
    await tab.goto('/');
    await tab.waitForLoadState('networkidle');
    await expect(html(tab)).toHaveAttribute('data-theme', theme);
    await tab.goto('/settings/appearance');
    await tab.waitForLoadState('networkidle');
    await expect(tab.getByRole('radio', { name: choose, exact: true })).toBeChecked();
    await expect(html(tab)).toHaveAttribute('data-theme', theme);
  });
}

// In local dev this not-found page comes back as Next's error shell, which the browser renders
// in full, so the <head> theme script never runs; the theme has to be applied anyway (#2120).
// A server-render failure on any page takes the same path.
test('a page React renders on the client keeps the stored Dark', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await page.addInitScript(() => localStorage.setItem('color-mode', 'dark'));
  await page.goto('/non-cycle/1');
  await page.waitForLoadState('networkidle');
  await expect(html(page)).toHaveAttribute('data-theme', 'navy-dark');
  await expect(html(page)).toHaveCSS('color-scheme', 'dark');
});

test('choosing Dark applies at once and survives a reload; Auto follows the device', async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('/settings/appearance');
  const radio = (name: string) => page.getByRole('radio', { name, exact: true });
  await expect(radio('Auto')).toBeChecked();
  await expect(html(page)).toHaveAttribute('data-theme', 'navy');

  await radio('Dark').check();
  await expect(html(page)).toHaveAttribute('data-theme', 'navy-dark');
  await expect(html(page)).toHaveCSS('color-scheme', 'dark');

  await page.reload();
  await expect(radio('Dark')).toBeChecked();
  await expect(html(page)).toHaveAttribute('data-theme', 'navy-dark');

  await radio('Auto').check();
  await expect(html(page)).toHaveAttribute('data-theme', 'navy');
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(html(page)).toHaveAttribute('data-theme', 'navy-dark');
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(html(page)).toHaveAttribute('data-theme', 'navy');
});
