import { test, expect } from './fixtures';

// Mock API base. Host pinned to 127.0.0.1 (not localhost): IPv4-only dev servers + Windows
// localhost -> ::1 (#741). The PORT is injected per-run by playwright.config.ts so concurrent
// worktree runs don't collide (#746); the literal is a fallback for a bare `playwright test`.
const MOCK_API = process.env.PLAYWRIGHT_MOCK_API_URL ?? 'http://127.0.0.1:3004';

// Logging a complex on its card (#1496). The mock plans the Bear complex (deadlift × 1,
// squat × 2) in workout 1 and lists the sets logged in it under the slot, as the API does.

test.beforeEach(async ({ request }) => {
  await request.get(`${MOCK_API}/__reset?withComplex=true`);
});

test('logs two rounds of a complex, and shows them again on reload', async ({ page }) => {
  await page.goto('/macrocycle/1/workout/1');
  const card = page.getByRole('region', { name: 'Bear' });
  await expect(card.getByRole('heading', { level: 3, name: 'Bear' })).toBeVisible();

  await card.getByLabel('Weight (lbs) for Bear').fill('135');
  await card.getByRole('button', { name: 'Add a round of Bear' }).click();
  await card.getByRole('button', { name: 'Add a round of Bear' }).click();
  await card.getByLabel('Bear round 2 Squat reps').fill('1');

  const saves: unknown[] = [];
  page.on('request', (req) => {
    if (req.method() === 'POST' && req.url().endsWith('/lift-records')) saves.push(req.postDataJSON());
  });
  await card.getByRole('button', { name: 'Save Bear rounds' }).click();
  const logged = card.getByRole('list', { name: 'Bear logged rounds' });
  await expect(logged.getByText('Round 2: deadlift × 1, Squat × 1 at 135 lbs')).toBeVisible();
  expect(saves).toHaveLength(4);

  await page.reload();
  const reloaded = page.getByRole('region', { name: 'Bear' }).getByRole('list', { name: 'Bear logged rounds' });
  await expect(reloaded.getByText('Round 1: deadlift × 1, Squat × 2 at 135 lbs')).toBeVisible();
  await expect(reloaded.getByText('Round 2: deadlift × 1, Squat × 1 at 135 lbs')).toBeVisible();
});

test('keeps a round added but not saved through a reload and the overview (#2180)', async ({ page }) => {
  await page.goto('/macrocycle/1/workout/1');
  const card = page.getByRole('region', { name: 'Bear' });
  await card.getByLabel('Weight (lbs) for Bear').fill('135');
  await card.getByRole('button', { name: 'Add a round of Bear' }).click();
  await card.getByLabel('Bear round 1 Squat reps').fill('3');

  for (const leave of [
    () => page.reload(),
    async () => {
      await page.getByRole('button', { name: /^Overview/ }).click();
      await page.getByRole('button', { name: 'Switch to per-lift view' }).click();
    },
  ]) {
    await leave();
    await expect(card.getByText('Round 1, not saved yet')).toBeVisible();
    await expect(card.getByLabel('Bear round 1 Squat reps')).toHaveValue('3');
    await expect(card.getByLabel('Weight (lbs) for Bear')).toHaveValue('135');
  }

  await card.getByRole('button', { name: 'Save Bear rounds' }).click();
  const logged = card.getByRole('list', { name: 'Bear logged rounds' });
  await expect(logged.getByText('Round 1: deadlift × 1, Squat × 3 at 135 lbs')).toBeVisible();
  await page.reload();
  await expect(logged.getByText('Round 1: deadlift × 1, Squat × 3 at 135 lbs')).toBeVisible();
  await expect(card.getByText(/not saved yet/)).toHaveCount(0);
});

// Next.js serves Back and Forward from its cache of each page, so the logger came back as it was
// before this visit's rounds until it refreshed after each save (#1773).
test('shows a round saved on this visit after going to another page and back', async ({ page }) => {
  await page.goto('/macrocycle/1/workout/1');
  const card = page.getByRole('region', { name: 'Bear' });
  await card.getByLabel('Weight (lbs) for Bear').fill('135');
  await card.getByRole('button', { name: 'Add a round of Bear' }).click();
  await card.getByRole('button', { name: 'Save Bear rounds' }).click();
  const round = 'Round 1: deadlift × 1, Squat × 2 at 135 lbs';
  await expect(card.getByRole('list', { name: 'Bear logged rounds' }).getByText(round)).toBeVisible();

  await page.getByRole('navigation', { name: 'Primary' }).getByRole('link', { name: 'History' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Lift History' })).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/\/macrocycle\/1\/workout\/1$/);
  const back = page.getByRole('region', { name: 'Bear' }).getByRole('list', { name: 'Bear logged rounds' });
  await expect(back.getByText(round)).toBeVisible();
});

// globals.css strips every button's background and border, so a button with no class reads as
// plain text (#1556). Every complexes button on Settings → Groups, in its list and its form, must keep a
// visible border or a filled background once the page's CSS has loaded.
test('styles every Settings → Groups complexes button as a button', async ({ page }) => {
  await page.goto('/settings/groups');
  const editor = page.locator('section', { has: page.getByRole('heading', { level: 2, name: 'Complexes' }) });
  await expect(editor.getByRole('button', { name: 'Edit Bear' })).toBeVisible();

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

  await expectStyled('list');
  await editor.getByRole('button', { name: 'Edit Bear' }).click();
  await expect(editor.getByRole('button', { name: 'Save complex' })).toBeVisible();
  await expectStyled('form');
});

// A built-in complex is copied into the new-complex form and saved as the lifter's own (#2088).
test('copies a built-in complex and saves the copy as the lifter’s own', async ({ page }) => {
  await page.goto('/settings/groups');
  const editor = page.locator('section', { has: page.getByRole('heading', { level: 2, name: 'Complexes' }) });
  await editor.getByRole('button', { name: 'Copy Javorek Complex 1' }).click();

  const form = editor.getByRole('form', { name: 'New complex' });
  await expect(form.getByLabel('Complex name')).toHaveValue('Javorek Complex 1 (copy)');
  await expect(form.getByLabel('Lift 5', { exact: true })).toHaveValue('Barbell Row');
  await form.getByLabel('Reps 1').fill('8');
  await form.getByRole('button', { name: 'Save complex' }).click();

  const own = editor.getByRole('list', { name: 'Your complexes' });
  await expect(own.getByText('Javorek Complex 1 (copy)', { exact: true })).toBeVisible();
  await expect(own.getByText(/^Upright Row × 8 → High-pull Snatch × 6/)).toBeVisible();
  // The built-in is unchanged, and still there after a reload.
  await page.reload();
  await expect(
    editor.getByRole('list', { name: 'Built-in complexes' }).getByText(/^Upright Row × 6 → High-pull Snatch × 6/),
  ).toHaveCount(1);
  await expect(editor.getByRole('list', { name: 'Your complexes' }).getByText('Javorek Complex 1 (copy)', { exact: true })).toBeVisible();
});

// Interval timing (#1556): set in Settings → Groups, it shows on the complex's card, which
// links to the details page where the timer runs. The mock plans no working sets for Bear, so the
// rounds themselves and their timing are covered by apps/web/lib/__tests__/complexInterval.test.ts.
test('shows a complex’s interval timing on the workout once Settings sets it', async ({ page }) => {
  await page.goto('/settings/groups');
  await page.getByRole('button', { name: 'Edit Bear' }).click();
  await page.getByLabel('Time each round, with rest between').check();
  await page.getByLabel('Work (seconds)').fill('45');
  await page.getByLabel('Rest (seconds)').fill('15');
  await page.getByLabel('Rounds, at most').fill('3');
  await page.getByRole('button', { name: 'Save complex' }).click();
  await expect(
    page.getByRole('list', { name: 'Your complexes' }).getByText(/45 s work, 15 s rest, up to 3 rounds/),
  ).toBeVisible();

  await page.goto('/macrocycle/1/workout/1');
  const card = page.getByRole('region', { name: 'Bear' });
  await expect(card.getByText('Intervals: 45 s work, 15 s rest, up to 3 rounds')).toBeVisible();
  // The timer runs on the workout itself (#2709), so the rounds are timed here.
  await card.getByRole('button', { name: '▶ Time the rounds' }).click();
  await expect(page.getByRole('region', { name: 'Workout timer' })).toBeVisible();
  await expect(page).toHaveURL(/\/macrocycle\/1\/workout\/1$/);
});
