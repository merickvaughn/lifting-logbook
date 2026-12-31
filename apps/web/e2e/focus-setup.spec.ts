import { test, expect, type Page } from './fixtures';

// Mock API base. Host pinned to 127.0.0.1 (not localhost): IPv4-only dev servers + Windows
// localhost -> ::1 (#741). The PORT is injected per-run by playwright.config.ts so concurrent
// worktree runs don't collide (#746); the literal is a fallback for a bare `playwright test`.
const MOCK_API = process.env.PLAYWRIGHT_MOCK_API_URL ?? 'http://127.0.0.1:3004';

// Focus work setup (#1057). Warm the route once: its first cold compile in Next dev on
// Windows can outlast the default test timeout (#698).
test.beforeAll(async ({ browser }, testInfo) => {
  test.setTimeout(120_000);
  const page = await browser.newPage({ baseURL: testInfo.project.use.baseURL });
  await page.goto('/programs/focus', { timeout: 90_000 });
  await expect(page.getByRole('heading', { name: 'Focus work', level: 1 })).toBeVisible({ timeout: 90_000 });
  await page.close();
});

/** Waits for the save `method` sends to `/v1/focus…`, so a reload reads what it stored. */
function saved(page: Page, method: string) {
  return page.waitForResponse((res) => res.request().method() === method && new URL(res.url()).pathname.startsWith('/v1/focus'));
}

test('Programs links to focus work, and a new focus block saves', async ({ page, request }) => {
  await request.get(`${MOCK_API}/__reset`);
  await page.goto('/programs');
  await page.getByRole('link', { name: 'Focus work' }).click();
  await expect(page).toHaveURL(/\/programs\/focus$/);
  await expect(page.getByText('No focus blocks are running. Add one below.')).toBeVisible();

  await page.getByRole('combobox', { name: 'Area or quality for a new focus block' }).selectOption('Triceps');
  const created = saved(page, 'POST');
  await page.getByRole('button', { name: '+ Add focus block' }).click();
  await created;

  // The new focus block opens for editing.
  // The card's own toggle, not its "Raise/Lower priority of Triceps" buttons.
  const cardToggle = /^Triceps (Monthly|Quarterly)/;
  const toggle = page.getByRole('button', { name: cardToggle, expanded: true });
  await expect(toggle).toContainText('Monthly');
  const patched = saved(page, 'PATCH');
  await page.getByRole('radiogroup', { name: 'Period' }).getByRole('radio', { name: 'Quarterly' }).click();
  await patched;
  await expect(toggle).toContainText('Quarterly');

  await page.reload();
  await expect(page.getByRole('button', { name: cardToggle })).toContainText('Quarterly');
});

// #2556: Focus work was reachable only from Programs. From the home page, links alone lead there.
test('from the home page, links lead to focus work, where a block is added', async ({ page, request }) => {
  await request.get(`${MOCK_API}/__reset`);
  await page.goto('/');
  await page.getByRole('link', { name: 'Current Macrocycle' }).click();
  await expect(page).toHaveURL(/\/macrocycle\/\d+$/);
  await page.getByRole('navigation', { name: 'Macrocycle pages' }).getByRole('link', { name: /Focus Work/ }).click();
  await expect(page).toHaveURL(/\/programs\/focus$/);

  await page.getByRole('combobox', { name: 'Area or quality for a new focus block' }).selectOption('Triceps');
  const created = saved(page, 'POST');
  await page.getByRole('button', { name: '+ Add focus block' }).click();
  await created;
  await expect(page.getByRole('button', { name: /^Triceps (Monthly|Quarterly)/, expanded: true })).toBeVisible();
});

test('a Power block is added from the strength qualities, and is kept after a reload (#2306)', async ({ page, request }) => {
  await request.get(`${MOCK_API}/__reset`);
  await page.goto('/programs/focus');
  const picker = page.getByRole('combobox', { name: 'Area or quality for a new focus block' });
  await expect(picker.locator('optgroup')).toHaveCount(2);
  await expect(picker.locator('optgroup[label="Strength qualities"] option')).toHaveCount(8);
  await picker.selectOption('Power');
  const created = saved(page, 'POST');
  await page.getByRole('button', { name: '+ Add focus block' }).click();
  expect((await created).request().postDataJSON()).toMatchObject({ area: 'Power', selection: 'rotate', progression: 'double' });
  await expect(page.getByText('Power Clean', { exact: true }).first()).toBeVisible();

  await page.reload();
  await expect(page.getByRole('button', { name: /^Power (Monthly|Quarterly)/ })).toBeVisible();
});

test('the program page links to focus work', async ({ page, request }) => {
  await request.get(`${MOCK_API}/__reset`);
  await page.goto('/macrocycle/1/program');
  await expect(page.getByRole('link', { name: 'Set up focus work' })).toHaveAttribute('href', '/programs/focus');
});

// #2560: with blocks, the link says it edits them.
test('the program page links to edit focus blocks once there are some', async ({ page, request }) => {
  await request.get(`${MOCK_API}/__reset?withFocusBlocks=true`);
  await page.goto('/macrocycle/1/program');
  await page.getByRole('link', { name: 'Edit focus blocks' }).click();
  await expect(page).toHaveURL(/\/programs\/focus$/);
});

// A browser drops focus from a button that becomes disabled, which jsdom doesn't (#2518).
// #2814: the add row chooses how long a new block runs, each length naming its end.
test('a block added to the end of the quarter keeps that length after a reload', async ({ page, request }) => {
  await request.get(`${MOCK_API}/__reset`);
  await page.clock.setFixedTime(new Date('2026-11-20T12:00:00'));
  await page.goto('/programs/focus');
  await page.getByRole('combobox', { name: 'Area or quality for a new focus block' }).selectOption('Triceps');
  const length = page.getByRole('combobox', { name: 'Length of a new focus block' });
  await expect(length).toHaveValue('month');
  await length.selectOption({ label: 'To the end of the quarter, Thu, Dec 31' });
  const created = saved(page, 'POST');
  await page.getByRole('button', { name: '+ Add focus block' }).click();
  expect((await created).request().postDataJSON()).toMatchObject({ area: 'Triceps', period: 'quarterly', align: 'calendar' });

  await page.reload();
  // A calendar quarter's header names the quarter, which ends December 31.
  await expect(page.getByRole('button', { name: /^Triceps Quarterly/ })).toContainText('Quarterly · Q4 2026');
});

test.describe('keyboard focus after a create', () => {
  /** A day in the last ten of its month, so the seeded Biceps block asks what follows it. */
  const ENDING = '2026-10-26';
  const focused = (page: Page) => page.evaluate(() => document.activeElement?.textContent?.trim() ?? '');

  test.beforeEach(async ({ page, request }) => {
    await request.get(`${MOCK_API}/__reset?withFocusBlocks=${ENDING}`);
    await page.clock.setFixedTime(new Date(`${ENDING}T12:00:00`));
    await page.goto('/programs/focus');
  });

  // After the save, focus goes to the new block's header, brought into view (#2629 usability test).
  test('stays on + Add focus block while it saves, then goes to the new block’s header', async ({ page }) => {
    const add = page.getByRole('button', { name: '+ Add focus block' });
    let answer: () => void = () => undefined;
    const held = new Promise<void>((resolve) => (answer = resolve));
    await page.route('**/v1/focus**', async (route) => {
      if (route.request().method() === 'POST') await held;
      await route.continue();
    });
    await page.getByRole('combobox', { name: 'Area or quality for a new focus block' }).selectOption('Triceps');
    await add.press('Enter');
    await expect(add).toHaveAttribute('aria-disabled', 'true');
    expect(await focused(page)).toBe('+ Add focus block');
    answer();
    await expect(page.getByText('Added the Triceps focus block.')).toBeAttached();
    await expect(add).not.toHaveAttribute('aria-disabled');
    await expect(page.getByRole('button', { name: /^Triceps (Monthly|Quarterly)/, expanded: true })).toBeFocused();
  });

  // #2526: an open block held 40-odd Tab stops between + Add focus block and the prompts above it.
  // The add now leaves focus on the new block's header, above its settings.
  test('gets from + Add focus block back to Renew in at most 20 key presses', async ({ page }) => {
    const add = page.getByRole('button', { name: '+ Add focus block' });
    await page.getByRole('combobox', { name: 'Area or quality for a new focus block' }).selectOption('Triceps');
    const created = saved(page, 'POST');
    await add.press('Enter');
    await created;
    await expect(page.getByRole('button', { name: /^Triceps (Monthly|Quarterly)/, expanded: true })).toBeFocused();

    // The add's own Enter counts.
    let presses = 1;
    while (!(await focused(page)).startsWith('Renew for') && presses <= 20) {
      await page.keyboard.press('Shift+Tab');
      presses += 1;
    }
    expect(await focused(page)).toBe('Renew for November');
    expect(presses).toBeLessThanOrEqual(20);
  });

  // #2629: on a phone, right after the add, the new block's header and the line saying its changes
  // save are on screen, and Done at its end closes it.
  test('a new block says its changes save, without scrolling, at 375 by 812', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    const add = page.getByRole('button', { name: '+ Add focus block' });
    await page.getByRole('combobox', { name: 'Area or quality for a new focus block' }).selectOption('Triceps');
    await add.scrollIntoViewIfNeeded();
    const created = saved(page, 'POST');
    await add.click();
    await created;
    const toggle = page.getByRole('button', { name: /^Triceps (Monthly|Quarterly)/, expanded: true });
    await expect(toggle).toBeFocused();
    await expect(toggle).toBeInViewport({ ratio: 1 });
    await expect(page.getByText(/^Changes save as you make them\./)).toBeInViewport({ ratio: 1 });
    await expect(page.getByRole('radiogroup', { name: 'Period' })).toBeInViewport();
    await page.getByRole('button', { name: 'Done with Triceps' }).click();
    await expect(page.getByRole('button', { name: /^Triceps (Monthly|Quarterly)/, expanded: false })).toBeFocused();
  });

  test('stays on + Add focus block when the save fails', async ({ page }) => {
    await page.route('**/v1/focus**', (route) => (route.request().method() === 'POST' ? route.abort() : route.continue()));
    await page.getByRole('button', { name: '+ Add focus block' }).press('Enter');
    await expect(page.getByText(/A change didn’t save/)).toBeVisible();
    expect(await focused(page)).toBe('+ Add focus block');
  });

  for (const name of ['Renew for November', 'Queue'] as const) {
    test(`goes to the list’s heading after ${name}`, async ({ page }) => {
      const prompt = page.getByRole('region', { name: 'Biceps focus block ending' });
      const created = saved(page, 'POST');
      await prompt.getByRole('button', { name }).press('Enter');
      await created;
      await expect(prompt).toHaveCount(0);
      expect(await focused(page)).toMatch(/^Active focus blocks/);
    });
  }
});

// The lift pool autosaves every edit as a PATCH of the whole pool (#2233).
test.describe('the lift pool', () => {
  const shoulders = /^Shoulders (Monthly|Quarterly)/;

  /** Opens the seeded Shoulders block (Lateral Raise, Face Pull) for editing. */
  async function openShoulders(page: Page) {
    await page.getByRole('button', { name: shoulders, expanded: false }).click();
    await expect(page.getByRole('button', { name: shoulders, expanded: true })).toBeVisible();
  }

  type PoolEntry = { lift: string; include: string; ruleLift: string; ruleInstead?: string; swapTo: string; sets: number; repsLow: number; repsHigh: number; weight: number };

  /** Runs `edit`, waits for the PATCH it sends, and returns that PATCH's body. */
  async function patchFrom(page: Page, edit: () => Promise<unknown>) {
    const patched = saved(page, 'PATCH');
    await edit();
    return (await patched).request().postDataJSON() as { overlap?: string; pool?: PoolEntry[] };
  }

  const useSwap = (page: Page) =>
    patchFrom(page, () =>
      page.getByRole('radiogroup', { name: 'When planned work trains shoulders' }).getByRole('radio', { name: 'Swap' }).click(),
    );
  const swapLateralRaiseTo = (page: Page, lift: string) =>
    patchFrom(page, () => page.getByRole('combobox', { name: 'On overlap, swap Lateral Raise to' }).selectOption(lift));

  test.beforeEach(async ({ page, request }) => {
    await request.get(`${MOCK_API}/__reset?withFocusBlocks=true`);
    await page.goto('/programs/focus');
    await openShoulders(page);
  });

  // #2558: at 320 px the rep-range steppers wrap inside their row instead of running past it.
  test('every button of a pool row stays inside the row at 320 px', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 700 });
    const rows = page.getByRole('listitem').filter({ has: page.getByRole('button', { name: /^Remove .+ from the pool$/ }) });
    await expect(rows.first()).toBeVisible();
    for (const row of await rows.all()) {
      const box = await row.boundingBox();
      for (const button of await row.getByRole('button').all()) {
        const edge = await button.boundingBox();
        expect(edge && box && edge.x + edge.width <= box.x + box.width + 0.5).toBe(true);
      }
    }
  });

  test('adds a lift from the catalog', async ({ page }) => {
    const body = await patchFrom(page, () =>
      page.getByRole('combobox', { name: 'Add a lift to the Shoulders pool' }).selectOption('Overhead Press'),
    );
    expect(body.pool?.map((entry) => entry.lift)).toEqual(['Lateral Raise', 'Face Pull', 'Overhead Press']);

    await page.reload();
    await openShoulders(page);
    await expect(page.getByRole('button', { name: 'Remove Overhead Press from the pool' })).toBeVisible();
  });

  test('removing a lift clears the swap target that named it', async ({ page }) => {
    expect((await useSwap(page)).overlap).toBe('swap');
    const target = await swapLateralRaiseTo(page, 'Face Pull');
    expect(target.pool?.find((entry) => entry.lift === 'Lateral Raise')?.swapTo).toBe('Face Pull');

    const removed = await patchFrom(page, () => page.getByRole('button', { name: 'Remove Face Pull from the pool' }).click());
    expect(removed.pool).toEqual([expect.objectContaining({ lift: 'Lateral Raise', swapTo: '' })]);

    await page.reload();
    await openShoulders(page);
    await expect(page.getByRole('button', { name: 'Remove Face Pull from the pool' })).toHaveCount(0);
    await expect(page.getByRole('combobox', { name: 'On overlap, swap Lateral Raise to' })).toHaveValue('');
  });

  test("a lift's include rule, swap target, sets, rep range and weight save", async ({ page }) => {
    await useSwap(page);
    const include = await patchFrom(page, () =>
      page.getByRole('combobox', { name: 'Include Lateral Raise' }).selectOption('always'),
    );
    expect(include.pool?.[0]).toMatchObject({ lift: 'Lateral Raise', include: 'always' });
    expect((await swapLateralRaiseTo(page, 'Face Pull')).pool?.[0]).toMatchObject({ swapTo: 'Face Pull' });
    // Seeded at 3 sets of 10–12 at 25.
    const step = (name: string) => patchFrom(page, () => page.getByRole('button', { name: `Increase ${name} (Lateral Raise)` }).click());
    expect((await step('Sets')).pool?.[0]).toMatchObject({ sets: 4 });
    expect((await step('Most reps')).pool?.[0]).toMatchObject({ repsHigh: 13 });
    expect((await step('Fewest reps')).pool?.[0]).toMatchObject({ repsLow: 11 });
    expect((await step('Weight')).pool?.[0]).toMatchObject({ weight: 27.5 });
    // The block confirms each stored change, with no Save button to press (#2559).
    await expect(page.getByRole('status').filter({ hasText: 'Saved Lateral Raise’s settings.' })).toBeVisible();

    await page.reload();
    await openShoulders(page);
    await expect(page.getByRole('combobox', { name: 'Include Lateral Raise' })).toHaveValue('always');
    await expect(page.getByRole('combobox', { name: 'On overlap, swap Lateral Raise to' })).toHaveValue('Face Pull');
    await expect(page.getByRole('status', { name: 'Sets (Lateral Raise)' })).toHaveText('4');
    await expect(page.getByRole('status', { name: 'Fewest reps (Lateral Raise)' })).toHaveText('11');
    await expect(page.getByRole('status', { name: 'Most reps (Lateral Raise)' })).toHaveText('13');
    await expect(page.getByRole('status', { name: 'Weight (Lateral Raise)' })).toHaveText(/27\.5/);
  });

  // #2539: the lifter's whole journey, from the editor to the workout that plans the rule's lift.
  // #2606: the rule has its own picker, the substitute is set to stand in from the same row, and
  // the collapsed block lists the rule.
  test('a rule lift can do another lift instead, and the workout says so', async ({ page }) => {
    // Workout 1 of the mock plans squat.
    const sitOut = page.getByRole('combobox', { name: 'Sit out on days with (Lateral Raise sits out on days this lift is planned)' });
    // Program rows store a catalog lift under its id; the list shows its name (#2563).
    await expect(sitOut.getByRole('option', { name: 'Bench Press' })).toHaveAttribute('value', 'bench-press');
    const rule = await patchFrom(page, () => sitOut.selectOption('Squat'));
    expect(rule.pool?.[0]).toMatchObject({ include: 'rule', ruleLift: 'Squat' });
    await expect(page.getByRole('combobox', { name: 'Include Lateral Raise' })).toHaveValue('auto');
    const instead = page.getByRole('combobox', { name: 'Instead, do (in place of Lateral Raise when Squat is planned)' });
    const body = await patchFrom(page, () => instead.selectOption('Face Pull'));
    expect(body.pool?.[0]).toMatchObject({ include: 'rule', ruleLift: 'Squat', ruleInstead: 'Face Pull' });
    const onlyInPlace = page.getByRole('checkbox', { name: 'Do Face Pull only in Lateral Raise’s place' });
    const standIn = await patchFrom(page, () => onlyInPlace.check());
    expect(standIn.pool?.[1]).toMatchObject({ lift: 'Face Pull', include: 'swap' });

    await page.reload();
    await expect(page.getByRole('list', { name: 'Shoulders sit-out rules' })).toHaveText(
      'Lateral Raise sits out on Squat days (Face Pull instead)',
    );
    await openShoulders(page);
    await expect(instead).toHaveValue('Face Pull');
    await expect(onlyInPlace).toBeChecked();
    await expect(page.getByRole('combobox', { name: 'Include Face Pull' })).toHaveValue('swap');

    await page.goto('/macrocycle/1/workout/1/detail');
    const focus = page.getByRole('region', { name: 'Focus work' });
    await expect(focus.getByRole('button', { name: /^Face Pull/ })).toBeVisible();
    await expect(focus.getByRole('button', { name: /^Lateral Raise/ })).toHaveCount(0);
    await expect(focus.getByText('Instead of Lateral Raise: Squat is planned')).toBeVisible();
  });

  // #2540: a lift can run a catalog program's style, which the workout plans set by set.
  test("a lift's style and training max save, and the workout plans the style", async ({ page }) => {
    const style = page.getByRole('combobox', { name: 'Style (Lateral Raise)' });
    const chosen = await patchFrom(page, () => style.selectOption('Reverse pyramid (RPT, Leangains)'));
    expect(chosen.pool?.[0]).toMatchObject({ style: 'reverse_pyramid', sets: 3, repsLow: 6, repsHigh: 6 });
    // Seeded at a training max of 40.
    const max = await patchFrom(page, () => page.getByRole('button', { name: 'Increase Training max (Lateral Raise)' }).click());
    expect(max.pool?.[0]).toMatchObject({ trainingMax: 45 });

    await page.reload();
    await openShoulders(page);
    await expect(style).toHaveValue('reverse_pyramid');
    await expect(page.getByRole('status', { name: 'Training max (Lateral Raise)' })).toHaveText(/45/);

    await page.goto('/macrocycle/1/workout/1/detail');
    const focus = page.getByRole('region', { name: 'Focus work' });
    await expect(focus.getByRole('button', { name: /^Lateral Raise.*3 × 6, top set all-out/ })).toBeVisible();
  });

  // #2570: put on the wave today, the lift starts at week 1.
  test('the 5/3/1 wave saves, and the workout plans its week', async ({ page }) => {
    const style = page.getByRole('combobox', { name: 'Style (Lateral Raise)' });
    const chosen = await patchFrom(page, () => style.selectOption('5/3/1 wave (Wendler)'));
    expect(chosen.pool?.[0]).toMatchObject({ style: 'wave_531', sets: 3, repsLow: 5, repsHigh: 5 });
    // #2582: the weeks and the raise are on the card, the styles' explanations a click away.
    const weeks = page.getByRole('list', { name: 'The wave’s weeks' });
    await expect(weeks.getByRole('listitem')).toHaveCount(4);
    await expect(weeks.getByRole('listitem').first()).toHaveText(/^Week 1: 5 reps @ \d/);
    await expect(page.getByText(/Once week 3 is logged, the max rises by [\d.]+ lbs, to [\d.]+ lbs, for the next wave\./)).toBeVisible();
    await page.getByText('What the styles do').first().click();
    await expect(page.getByText(/4 weeks of 3 sets, heaviest last/).first()).toBeVisible();

    await page.reload();
    await openShoulders(page);
    await expect(style).toHaveValue('wave_531');

    await page.goto('/macrocycle/1/workout/1/detail');
    const focus = page.getByRole('region', { name: 'Focus work' });
    const lift = focus.getByRole('button', { name: /^Lateral Raise.*Week 1 of 4: 3 × 5, last set all-out/ });
    await expect(lift).toBeVisible();
    await lift.click();
    await expect(focus.getByText(/The max goes up by [\d.]+ lbs, to [\d.]+ lbs, once week 3 is logged\./)).toBeVisible();
  });
});

// What a deload week does to a block's focus work (#2234).
test('the deload choice saves and is kept after a reload', async ({ page, request }) => {
  await request.get(`${MOCK_API}/__reset?withFocusBlocks=true`);
  await page.goto('/programs/focus');
  const shoulders = /^Shoulders (Monthly|Quarterly)/;
  await page.getByRole('button', { name: shoulders, expanded: false }).click();

  const deload = page.getByRole('radiogroup', { name: 'In a deload week' });
  await expect(deload.getByRole('radio', { name: 'No change' })).toHaveAttribute('aria-checked', 'true');
  // The seeded pool has no recorded session, so the suggestion is Reduce.
  await expect(page.getByText(/Suggested: Reduce\. No focus session recorded yet to judge from\./)).toBeVisible();

  const patched = saved(page, 'PATCH');
  await deload.getByRole('radio', { name: 'Skip' }).click();
  expect((await patched).request().postDataJSON()).toMatchObject({ deload: 'skip' });
  await expect(page.getByText('A deload week plans no focus work.', { exact: false })).toBeVisible();

  await page.reload();
  await page.getByRole('button', { name: shoulders, expanded: false }).click();
  await expect(
    page.getByRole('radiogroup', { name: 'In a deload week' }).getByRole('radio', { name: 'Skip' }),
  ).toHaveAttribute('aria-checked', 'true');
});

test('a deload workout says what each block’s choice did to its focus work', async ({ page, request }) => {
  // Workout 1 plays as a deload week in the mock.
  await request.get(`${MOCK_API}/__reset?withFocusBlocks=true&deloadWorkout=1`);
  await page.goto('/programs/focus');
  const shoulders = /^Shoulders (Monthly|Quarterly)/;
  await page.getByRole('button', { name: shoulders, expanded: false }).click();
  const patched = saved(page, 'PATCH');
  await page.getByRole('radiogroup', { name: 'In a deload week' }).getByRole('radio', { name: 'Skip' }).click();
  await patched;

  await page.goto('/macrocycle/1/workout/1/detail', { timeout: 90_000 });
  await expect(page.getByText('Deload week, so focus work is skipped to give the week to recovery.')).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.locator('p', { hasText: 'Lateral Raise skipped: deload week' })).toBeVisible();
  // Biceps kept No change, so it plans as any other week, with no deload note of its own.
  await expect(page.getByText(/Deload week, so half the sets/)).toHaveCount(0);
});

test('reorders focus blocks, saves the daily focus guide, and plans this week', async ({ page, request }) => {
  await request.get(`${MOCK_API}/__reset?withFocusBlocks=true`);
  await page.goto('/programs/focus');

  // This week lists every active focus block's lifts for each workout.
  await expect(page.getByText('Every workout fits the guide')).toBeVisible();
  await expect(page.getByText('Lateral Raise, Face Pull, Hammer Curl').first()).toBeVisible();

  const reordered = saved(page, 'PUT');
  await page.getByRole('button', { name: 'Raise priority of Biceps' }).click();
  await reordered;
  const guide = saved(page, 'PUT');
  await page.getByRole('button', { name: 'Increase Extra sets per day' }).click();
  await guide;

  await page.reload();
  const toggles = page.getByRole('button', { expanded: false }).filter({ hasText: /Shoulders|Biceps/ });
  await expect(toggles.first()).toContainText('Biceps');
  await expect(page.getByRole('status', { name: 'Extra sets per day' })).toHaveText('10');
  await expect(page.getByText('Hammer Curl, Lateral Raise, Face Pull').first()).toBeVisible();
});
