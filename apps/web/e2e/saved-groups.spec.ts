import { test, expect, type Locator, type Page } from '@playwright/test';

// Mock API base. Host pinned to 127.0.0.1 (not localhost): IPv4-only dev servers + Windows
// localhost -> ::1 (#741). The PORT is injected per-run by playwright.config.ts so concurrent
// worktree runs don't collide (#746); the literal is a fallback for a bare `playwright test`.
const MOCK_API = process.env.PLAYWRIGHT_MOCK_API_URL ?? 'http://127.0.0.1:3004';

// Saved supersets and circuits in Settings → Groups (#1742). The mock API keeps the groups it is
// sent, so a reload shows what the page created, edited and deleted.

test.beforeEach(async ({ request }) => {
  await request.get(`${MOCK_API}/__reset`);
});

const groupsSection = (page: Page): Locator =>
  page.locator('section', { has: page.getByRole('heading', { level: 2, name: 'Supersets and circuits' }) });

/** Lift `n`'s select; a plain label match would also find its "Remove group lift n" button. */
const liftSelect = (editor: Locator, n: number): Locator => editor.getByRole('combobox', { name: `Group lift ${n}`, exact: true });

test('creates, edits and deletes a superset or circuit, and a reload shows each', async ({ page }) => {
  await page.goto('/settings/groups');
  const editor = groupsSection(page);
  await expect(editor.getByText('No supersets or circuits yet.')).toBeVisible();

  await editor.getByRole('button', { name: 'New group' }).click();
  await editor.getByLabel('Group name').fill('Push Pull');
  await liftSelect(editor, 1).selectOption({ label: 'Bench Press' });
  await liftSelect(editor, 2).selectOption({ label: 'Barbell Row' });
  await editor.getByRole('button', { name: 'Save group' }).click();
  const list = editor.getByRole('list', { name: 'Your supersets and circuits' });
  await expect(list.getByText('Superset: Bench Press, Barbell Row')).toBeVisible();

  await page.reload();
  await expect(list.getByText('Superset: Bench Press, Barbell Row')).toBeVisible();
  await editor.getByRole('button', { name: 'Edit Push Pull' }).click();
  await editor.getByLabel('Group name').fill('Upper circuit');
  await editor.getByRole('button', { name: 'Add lift to group' }).click();
  await expect(editor.getByText('Circuit', { exact: true })).toBeVisible();
  await liftSelect(editor, 3).selectOption({ label: 'Dip' });
  await editor.getByRole('button', { name: 'Save group' }).click();
  await expect(list.getByText('Circuit: Bench Press, Barbell Row, Dip')).toBeVisible();

  await page.reload();
  await expect(list.getByText('Upper circuit', { exact: true })).toBeVisible();
  await expect(list.getByText('Push Pull', { exact: true })).toHaveCount(0);
  await editor.getByRole('button', { name: 'Delete Upper circuit' }).click();
  await editor.getByRole('button', { name: 'Yes, delete Upper circuit' }).click();
  await expect(editor.getByText('No supersets or circuits yet.')).toBeVisible();
  await expect(editor.getByRole('button', { name: 'New group' })).toBeFocused();

  await page.reload();
  await expect(editor.getByText('No supersets or circuits yet.')).toBeVisible();
});

// globals.css strips every button's background and border, so a button with no class reads as
// plain text (#1556). Every button of the supersets and circuits section, in its list, its delete
// confirmation and its form, must keep a visible border or a filled background once the page's CSS
// has loaded.
test('styles every Settings → Groups supersets and circuits button as a button', async ({ page }) => {
  await page.goto('/settings/groups');
  const editor = groupsSection(page);

  async function expectStyled(where: string) {
    const buttons = await editor.getByRole('button').all();
    expect(buttons.length, `buttons in the ${where}`).toBeGreaterThan(0);
    for (const button of buttons) {
      const { border, background, name } = await button.evaluate((el) => {
        const style = getComputedStyle(el);
        return {
          border: style.borderTopStyle !== 'none' && style.borderTopWidth !== '0px',
          background: style.backgroundColor !== 'rgba(0, 0, 0, 0)' && style.backgroundColor !== 'transparent',
          name: el.getAttribute('aria-label') ?? el.textContent,
        };
      });
      expect(border || background, `${name} in the ${where} has a border or a background`).toBe(true);
    }
  }

  await editor.getByRole('button', { name: 'New group' }).click();
  await expect(editor.getByRole('button', { name: 'Save group' })).toBeVisible();
  await expectStyled('form');
  await editor.getByLabel('Group name').fill('Push Pull');
  await liftSelect(editor, 1).selectOption({ label: 'Bench Press' });
  await liftSelect(editor, 2).selectOption({ label: 'Barbell Row' });
  await editor.getByRole('button', { name: 'Save group' }).click();
  await expect(editor.getByRole('button', { name: 'Edit Push Pull' })).toBeVisible();
  await expectStyled('list');
  await editor.getByRole('button', { name: 'Delete Push Pull' }).click();
  await expect(editor.getByRole('button', { name: 'Yes, delete Push Pull' })).toBeVisible();
  await expectStyled('delete confirmation');
});

// Settings → Complexes became Settings → Groups (#1742), through the real layouts.
test('sends the old Settings → Complexes address to Settings → Groups', async ({ page }) => {
  await page.goto('/settings/complexes');
  await expect(page).toHaveURL(/\/settings\/groups$/);
  await expect(page.getByRole('heading', { level: 2, name: 'Supersets and circuits' })).toBeVisible();
});

// The complexes are named where they're planned, and their tab names them (#2089).
test('reaches the complexes from the Programs page, under a tab that names them', async ({ page }) => {
  await page.goto('/programs');
  await page.getByRole('link', { name: 'Barbell complexes' }).click();
  await expect(page).toHaveURL(/\/settings\/groups$/);
  await expect(
    page.getByRole('navigation', { name: 'Settings sections' }).getByRole('link', { name: 'Complexes & Groups' }),
  ).toHaveAttribute('aria-current', 'page');
  await expect(page).toHaveTitle('Complexes & Groups — Settings — Lifting Logbook');
  await expect(page.getByRole('heading', { level: 2, name: 'Complexes' })).toBeVisible();
});
