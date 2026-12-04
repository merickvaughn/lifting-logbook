import { test, expect, type Page } from '@playwright/test';

// Mock API base. Host pinned to 127.0.0.1 (not localhost): IPv4-only dev servers + Windows
// localhost -> ::1 (#741). The PORT is injected per-run by playwright.config.ts so concurrent
// worktree runs don't collide (#746); the literal is a fallback for a bare `playwright test`.
const MOCK_API = process.env.PLAYWRIGHT_MOCK_API_URL ?? 'http://127.0.0.1:3004';

// globals.css strips every button's background and border, so a button with no class reads as
// plain text (#1557). Every button a Settings page renders, by default or once a form opens, must
// keep a visible border or a filled background once the page's CSS has loaded. Settings →
// Complexes is covered in complex-logging.spec.ts (#1556). The mock has no lift aliases, so
// Settings → Lift Aliases is covered by LiftAliasesList.test.tsx.

test.beforeEach(async ({ request }) => {
  await request.get(`${MOCK_API}/__reset`);
});

async function expectStyled(page: Page, where: string) {
  const buttons = await page.getByRole('main').getByRole('button').all();
  expect(buttons.length, `buttons on ${where}`).toBeGreaterThan(0);
  for (const button of buttons) {
    const { border, background, name } = await button.evaluate((el) => {
      const style = getComputedStyle(el);
      return {
        border: style.borderTopStyle !== 'none' && style.borderTopWidth !== '0px',
        background: style.backgroundColor !== 'rgba(0, 0, 0, 0)' && style.backgroundColor !== 'transparent',
        name: el.getAttribute('aria-label') ?? el.textContent,
      };
    });
    expect(border || background, `${name} on ${where} has a border or a background`).toBe(true);
  }
}

for (const [path, save] of [
  ['/settings/progression', 'Save'],
  ['/settings/units', 'Save'],
  ['/settings/weight-rounding', 'Save'],
] as const) {
  test(`styles the ${path} Save button as a button`, async ({ page }) => {
    await page.goto(path);
    await expect(page.getByRole('main').getByRole('button', { name: save, exact: true })).toBeVisible();
    await expectStyled(page, path);
  });
}

test('styles every Settings → Schedule button as a button', async ({ page }) => {
  await page.goto('/settings/schedule');
  const main = page.getByRole('main');
  await main.getByLabel('Rotating weeks').check();
  await main.getByRole('button', { name: 'Add week' }).click();
  await expect(main.getByRole('button', { name: 'Remove week' }).first()).toBeVisible();
  await expectStyled(page, 'Schedule');
});

test('styles every Settings → Strength Goals button as a button', async ({ page }) => {
  await page.goto('/settings/strength-goals');
  const main = page.getByRole('main');
  await expect(main.getByRole('button', { name: 'Record new body weight' })).toBeVisible();
  await expectStyled(page, 'Strength Goals');
  await main.getByRole('button', { name: 'Record new body weight' }).click();
  await expect(main.getByLabel('Body weight', { exact: true })).toBeVisible();
  await expectStyled(page, 'Strength Goals, recording body weight');
});

test('styles every Settings → Training Maxes button as a button', async ({ page }) => {
  await page.goto('/settings/training-maxes');
  const main = page.getByRole('main');
  await expect(main.getByRole('button', { name: 'Timeline' })).toBeVisible();
  await expectStyled(page, 'Training Maxes');
});

test('styles every Settings → Data button as a button', async ({ page }) => {
  await page.goto('/settings/data');
  const main = page.getByRole('main');
  await main.getByRole('button', { name: 'Clear training data…' }).click();
  await expect(main.getByRole('button', { name: 'Cancel' })).toBeVisible();
  await expectStyled(page, 'Data, confirming a clear');
});
