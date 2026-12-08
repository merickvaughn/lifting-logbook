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
  await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(20, 24, 29)');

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
