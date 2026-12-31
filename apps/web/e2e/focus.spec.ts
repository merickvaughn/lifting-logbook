import AxeBuilder from '@axe-core/playwright';
import { test, expect, clickOnceHydrated, expectMovedOn, type Locator, type Page } from './fixtures';

// Mock API base. Host pinned to 127.0.0.1 (not localhost): IPv4-only dev servers + Windows
// localhost -> ::1 (#741). The PORT is injected per-run by playwright.config.ts so concurrent
// worktree runs don't collide (#746); the literal is a fallback for a bare `playwright test`.
const MOCK_API = process.env.PLAYWRIGHT_MOCK_API_URL ?? 'http://127.0.0.1:3004';

const DETAIL = '/macrocycle/1/workout/1/detail';

// Focus work on workout details (#1058). The mock plans one Shoulders focus block of
// three lifts (nine sets) against a six-set daily guide, so the advice shows until a
// lift is trimmed.

test.beforeEach(async ({ request }) => {
  await request.get(`${MOCK_API}/__reset?withFocus=true`);
});

function headings(page: Page) {
  return page.getByRole('heading', { level: 2 });
}

// The focus controls go through `clickOnceHydrated` (fixtures.ts). Every one used with it is
// idempotent once it lands: placement radios, Keep everything / Show suggestion, Undo, Reset order,
// and Trim, which ignores a lift already trimmed and is disabled while a save is in flight.

test('shows focus work after the planned lifts, with the summary against the guide', async ({ page }) => {
  await page.goto(DETAIL);

  await expect(headings(page)).toHaveText(['Workout Summary', 'Planned', 'Focus work']);
  await expect(page.getByText('9 sets / 6 guide')).toBeVisible();
  const focus = page.getByRole('region', { name: 'Focus work' });
  await expect(focus.getByRole('button', { name: /Lateral Raise/ })).toBeVisible();
  await expect(focus.getByRole('button', { name: /Arnold Press/ })).toBeVisible();
});

// A rule lift whose lift is planned does its substitute, and the note says what it stands in for
// (#2539).
test('a rule lift sitting out shows its substitute, noted as instead of it', async ({ page }) => {
  await page.request.get(`${MOCK_API}/__reset?withFocus=true&withFocusSubstitute=true`);
  await page.goto(DETAIL);

  const focus = page.getByRole('region', { name: 'Focus work' });
  await expect(focus.getByRole('button', { name: /Cable Lateral Raise/ })).toBeVisible();
  await expect(focus.getByRole('button', { name: /^Lateral Raise/ })).toHaveCount(0);
  await expect(focus.getByText(/^Instead of Lateral Raise: .+ is planned$/)).toBeVisible();
});

// WCAG 2.2 SC 1.4.1: the Programs link differed from its sentence by color alone (#2460).
test('a link inside a sentence is underlined', async ({ page }) => {
  await page.goto(DETAIL);
  const link = page.getByText('Focus blocks are set up under').getByRole('link', { name: 'Programs → Focus' });
  await expect(link).toHaveAttribute('href', '/programs/focus');
  const results = await new AxeBuilder({ page }).withRules(['link-in-text-block']).analyze();
  expect(results.violations.flatMap((v) => v.nodes.map((n) => n.target.join(' ')))).toEqual([]);
  // The rule ran on the link, so an empty list means it passed.
  expect(results.passes.map((v) => v.id)).toContain('link-in-text-block');
});

test('trims the suggested lift, then undoes the trim', async ({ page }) => {
  await page.goto(DETAIL);

  const advice = page.getByRole('region', { name: 'Focus guide advice' });
  await expect(advice).toContainText('trimming Arnold Press brings today to 6 sets');
  await clickOnceHydrated(advice.getByRole('button', { name: 'Trim Arnold Press' }), page.getByText('6 sets / 6 guide'));

  await expect(advice).toBeHidden();
  const trimmed = page.locator('p', { hasText: /Arnold Press\s+trimmed for today/ });
  await expect(trimmed).toBeVisible();
  await expect(trimmed.locator('s')).toHaveText('Arnold Press');

  // Persisted: still trimmed after a reload.
  await page.reload();
  await expect(page.getByText('6 sets / 6 guide')).toBeVisible();

  await clickOnceHydrated(page.getByRole('button', { name: 'Undo' }), page.getByText('9 sets / 6 guide'));
  await expect(page.getByRole('region', { name: 'Focus guide advice' })).toBeVisible();
});

// Today's own mode and picks (#2235): both go to PUT focus-state, and the plan follows them.
test('changes how today’s lifts are chosen, then picks one', async ({ page }) => {
  await page.goto(DETAIL);
  const focus = page.getByRole('region', { name: 'Focus work' });
  const mode = focus.getByRole('combobox', { name: 'How lifts are chosen today for Shoulders' });
  const savedState = () =>
    page.waitForResponse((res) => res.request().method() === 'PUT' && new URL(res.url()).pathname.endsWith('/focus-state'));
  /** Chooses until `landed` shows, as `clickOnceHydrated` does for a click. */
  const choose = (value: string, landed: Locator) =>
    expect(async () => {
      await mode.selectOption(value, { timeout: 1_000 });
      await expect(landed).toBeVisible({ timeout: 1_000 });
    }).toPass({ timeout: 20_000 });

  // Fixed keeps the pool's first lift and says why the others are out.
  const skipped = focus.locator('p', { hasText: 'Face Pull skipped: fixed mode uses Lateral Raise' });
  await choose('fixed', skipped);
  await expect(skipped.locator('s')).toHaveText('Face Pull');

  const pickMode = savedState();
  const lateral = focus.getByRole('button', { name: '+ Lateral Raise' });
  await choose('pick', lateral);
  expect((await pickMode).request().postDataJSON()).toMatchObject({ modes: { 'fb-shoulders': 'pick' } });

  const picked = savedState();
  await lateral.click();
  expect((await picked).request().postDataJSON()).toMatchObject({
    modes: { 'fb-shoulders': 'pick' },
    picks: { 'fb-shoulders': ['Lateral Raise'] },
  });
  await expect(page.getByText('3 sets / 6 guide')).toBeVisible();

  await page.reload();
  await expect(mode).toHaveValue('pick');
  await expect(focus.getByRole('button', { name: '✓ Lateral Raise', pressed: true })).toBeVisible();
  await expect(page.getByText('3 sets / 6 guide')).toBeVisible();
});

// Any lift can be picked, not just the pool's (#2702), and one off the area says so.
test('picks a lift outside the pool, which is planned and named as off the area', async ({ page }) => {
  await page.goto(DETAIL);
  const focus = page.getByRole('region', { name: 'Focus work' });
  const mode = focus.getByRole('combobox', { name: 'How lifts are chosen today for Shoulders' });
  const another = focus.getByRole('combobox', { name: 'Pick another lift for Shoulders today' });
  await expect(async () => {
    await mode.selectOption('pick', { timeout: 1_000 });
    await expect(another).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 20_000 });

  // The area's lifts come first, tagged; Bench Press is further down, untagged.
  await expect(another.getByRole('option', { name: 'Bench Press', exact: true })).toBeAttached();
  const picked = page.waitForResponse(
    (res) => res.request().method() === 'PUT' && new URL(res.url()).pathname.endsWith('/focus-state'),
  );
  await another.selectOption('Bench Press');
  expect((await picked).request().postDataJSON()).toMatchObject({ picks: { 'fb-shoulders': ['Bench Press'] } });
  await expect(focus.getByRole('button', { name: '✓ Bench Press', pressed: true })).toBeVisible();
  await expect(
    focus.getByText('Bench Press doesn’t train Shoulders. Bench Press isn’t in this block’s lift pool, so the block won’t progress it or count it in its summary'),
  ).toBeVisible();
  await expect(page.getByText('3 sets / 6 guide')).toBeVisible();
});

test('keeps everything when asked, and remembers it', async ({ page }) => {
  await page.goto(DETAIL);

  await clickOnceHydrated(
    page.getByRole('button', { name: 'Keep everything' }),
    page.getByText(/Over the guide; keeping everything/),
  );

  await page.reload();
  await expect(page.getByRole('region', { name: 'Focus guide advice' })).toBeHidden();
  await clickOnceHydrated(
    page.getByRole('button', { name: 'Show suggestion' }),
    page.getByRole('region', { name: 'Focus guide advice' }),
  );
});

test('places focus work before, then interleaves and reorders it from the keyboard', async ({ page }) => {
  await page.goto(DETAIL);

  await clickOnceHydrated(
    page.getByRole('radio', { name: 'Before' }),
    page.getByRole('radio', { name: 'Before', checked: true }),
  );
  await expect(headings(page)).toHaveText(['Workout Summary', 'Focus work', 'Planned']);

  await page.getByRole('radio', { name: 'Interleave' }).click();
  await expect(headings(page)).toHaveText(['Workout Summary', 'Today’s order', 'Focus controls for today']);

  const order = page.getByRole('region', { name: 'Today’s order' });
  const firstRow = order.getByRole('listitem').first();
  await expect(firstRow).not.toContainText('Lateral Raise');

  const moveUp = order.getByRole('button', { name: 'Move Lateral Raise up' });
  await moveUp.focus();
  await page.keyboard.press('Enter');
  await expect(firstRow).toContainText('Lateral Raise');

  // Placement and order are saved for this workout.
  await page.reload();
  await expect(page.getByRole('radio', { name: 'Interleave' })).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByRole('region', { name: 'Today’s order' }).getByRole('listitem').first()).toContainText(
    'Lateral Raise',
  );

  const reloadedFirstRow = page.getByRole('region', { name: 'Today’s order' }).getByRole('listitem').first();
  await clickOnceHydrated(
    page.getByRole('button', { name: 'Reset order' }),
    reloadedFirstRow.filter({ hasNotText: 'Lateral Raise' }),
  );
});

for (const width of [375, 320]) {
  test(`keeps every control of an interleaved superset inside a ${width} px screen (#2461, #2462)`, async ({ page }) => {
    await page.request.get(`${MOCK_API}/__reset?withFocus=true&withRowGroup=true`);
    await page.setViewportSize({ width, height: 812 });
    await page.goto(DETAIL);
    await clickOnceHydrated(
      page.getByRole('radio', { name: 'Interleave' }),
      page.getByRole('radio', { name: 'Interleave', checked: true }),
    );

    const order = page.getByRole('region', { name: 'Today’s order' });
    const rows = order.getByRole('listitem');
    await expect(rows.nth(0)).toContainText('Superset A');
    await expect(rows.nth(1)).toContainText('Superset A');
    await expect(rows.nth(2)).toContainText('Lateral Raise');

    await expect(order).toContainText('Superset A stays together, so other lifts go before or after it.');

    const card = await order.boundingBox();
    const controls = order.locator('a:visible, button:visible');
    // History, up and down on every row, besides its header.
    expect(await controls.count()).toBeGreaterThanOrEqual((await rows.count()) * 4);
    for (const control of await controls.all()) {
      const box = await control.boundingBox();
      const right = (box?.x ?? Infinity) + (box?.width ?? 0);
      expect(right, (await control.getAttribute('aria-label')) ?? (await control.innerText())).toBeLessThanOrEqual(
        Math.min(width, (card?.x ?? 0) + (card?.width ?? 0)),
      );
    }
  });
}

test('the untimed logging page lists focus lifts and logs them as lift records (#1060)', async ({ page }) => {
  await page.goto('/macrocycle/1/workout/1');

  // The overview lists the planned lifts, then the focus lifts, tagged with their area.
  await page.getByRole('button', { name: 'Overview' }).click();
  const rows = page.getByRole('listitem');
  await expect(rows.filter({ hasText: 'Lateral Raise' })).toContainText('Focus · Shoulders');
  const names = await page.locator('[class*="overviewLiftName"]').allTextContents();
  expect(names.slice(-3)).toEqual(['Lateral Raise', 'Face Pull', 'Arnold Press']);

  await rows.filter({ hasText: 'Lateral Raise' }).getByRole('button', { name: 'Go to' }).click();
  await expect(page.getByText('Focus work · Shoulders · 3 × 10–12')).toBeVisible();

  // A focus set is an ordinary lift record against this workout, prefilled from its prescription.
  // It holds the max: it follows its block's progression, never the program's (#2232).
  const posted = page.waitForRequest(
    (req) => req.method() === 'POST' && new URL(req.url()).pathname.endsWith('/lift-records'),
  );
  await expect(page.getByLabel('Weight in lbs').first()).toHaveValue('25');
  await page.getByRole('button', { name: 'Log' }).first().click();
  expect((await posted).postDataJSON()).toMatchObject({
    workoutNum: 1,
    lift: 'Lateral Raise',
    setNum: 1,
    weight: 25,
    reps: 12,
    holdsMax: true,
  });
});

test('a focus lift logged at the top of its range plans more weight in the next workout (#2236)', async ({ page, request }) => {
  await request.get(`${MOCK_API}/__reset`);
  // As the API does, the mock progresses from a session inside the block and before today. The
  // block starts a week ago and the session is two days ago, clear of midnight in any time zone.
  const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
  const session = daysAgo(2);
  const created = await request.post(`${MOCK_API}/v1/focus/blocks?today=${daysAgo(0)}`, {
    data: {
      area: 'Shoulders',
      period: 'monthly',
      align: 'custom',
      start: daysAgo(7),
      selection: 'rules',
      overlap: 'reduce',
      progression: 'double',
      timer: { prep: 10, set: 45, rest: 60 },
      onEnd: 'prompt',
      nextArea: null,
      pool: [{ lift: 'Lateral Raise', include: 'auto', ruleLift: '', swapTo: '', sets: 3, repsLow: 10, repsHigh: 12, weight: 25, trainingMax: 40, percent: 65, rpe: 8 }],
    },
  });
  expect(created.status()).toBe(201);

  const weight = page.getByLabel('Weight in lbs').first();
  async function openLateralRaise(workoutNum: number) {
    await page.goto(`/macrocycle/1/workout/${workoutNum}`);
    await clickOnceHydrated(
      page.getByRole('button', { name: 'Go to Lateral Raise', exact: true }),
      page.getByRole('heading', { level: 2, name: 'Lateral Raise' }),
    );
  }

  // Before the session, workout 2 plans the block's own weight.
  await openLateralRaise(2);
  await expect(weight).toHaveValue('25');

  // Workout 1, done two days ago: every set opens at the top of the range, and is logged so.
  await openLateralRaise(1);
  await page.getByLabel('Date', { exact: true }).fill(session);
  const log = page.getByRole('button', { name: 'Log set' });
  for (let left = 3; left > 0; left--) {
    await expect(log).toHaveCount(left);
    const posted = page.waitForRequest((req) => req.method() === 'POST' && req.url().endsWith('/lift-records'));
    // Each log reloads the plan (`useRefreshAfterWrite`). The next tap waits for it, as a lifter
    // does, so a plan that this workout's own sets raised would be logged here every time (#2439).
    const reloaded = page.waitForResponse(
      (res) => res.request().headers()['rsc'] === '1' && new URL(res.url()).pathname === '/macrocycle/1/workout/1',
    );
    await log.first().click();
    expect((await posted).postDataJSON()).toMatchObject({ lift: 'Lateral Raise', weight: 25, reps: 12, date: session });
    await (await reloaded).finished();
  }
  await expectMovedOn(page, 'Lateral Raise');

  // The next workout plans the program's 5 lb increment on top, and its details page says why.
  await openLateralRaise(2);
  await expect(weight).toHaveValue('30');
  await page.goto('/macrocycle/1/workout/2/detail');
  await clickOnceHydrated(
    page.getByRole('region', { name: 'Focus work' }).getByRole('button', { name: /Lateral Raise/, expanded: false }),
    page.getByText('Last time: 12, 12, 12. Every set hit 12, so the weight is up: start at 10.'),
  );
});

test('falls back to the planned lifts with a notice when focus work fails to load', async ({ page, request }) => {
  await request.get(`${MOCK_API}/__reset?withFocusError=true`);
  await page.goto(DETAIL);

  await expect(page.getByText('Focus work couldn’t load, so only the planned lifts are shown.')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Planned Lifts' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Focus work' })).toHaveCount(0);
});
