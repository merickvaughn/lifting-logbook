import { test, expect, clickOnceHydrated } from './fixtures';

// Mock API base. Host pinned to 127.0.0.1 (not localhost): IPv4-only dev servers + Windows
// localhost -> ::1 (#741). The PORT is injected per-run by playwright.config.ts so concurrent
// worktree runs don't collide (#746); the literal is a fallback for a bare `playwright test`.
const MOCK_API = process.env.PLAYWRIGHT_MOCK_API_URL ?? 'http://127.0.0.1:3004';

test.beforeEach(async ({ request }) => {
  await request.get(`${MOCK_API}/__reset`);
});

// Timer settings and the in-flight run live in localStorage (`ll.timer.v1`).
// Playwright gives each test its own BrowserContext, so that storage already
// starts empty — deliberately NOT cleared via addInitScript, which re-runs on
// every navigation and would wipe the state the persistence tests below assert
// survives a reload.

// ---------------------------------------------------------------------------
// Workout detail — docked timer
// ---------------------------------------------------------------------------

// #1785: with a timer run active, every other signed-in page shows a bar that links back.
test('a running workout shows a bar on other pages that links back to it', async ({ page }) => {
  await page.goto('/macrocycle/1/workout/1/detail');
  const bar = page.getByRole('navigation', { name: 'Workout in progress' });
  const dock = page.getByRole('button', { name: 'Expand timer' });
  // The first click after a load can come before hydration and be lost (#2718).
  await clickOnceHydrated(page.getByRole('button', { name: '▶ Start timed workout' }), dock);
  // The workout's own page shows its timer, so no bar there.
  await expect(bar).toBeHidden();

  await page.goto('/history');
  await expect(bar).toBeVisible();
  const back = bar.getByRole('link', { name: /Workout 1/ });
  await expect(back).toContainText(/\d+:\d{2} (left|over)/);

  await back.click();
  await expect(page).toHaveURL(/\/macrocycle\/1\/workout\/1\/detail$/);
  await expect(dock).toBeVisible();
  await expect(bar).toBeHidden();

  // Ending the run ends the bar. The link above may have loaded the page afresh.
  const end = page.getByRole('dialog').getByRole('button', { name: 'End timer' });
  await clickOnceHydrated(dock, end);
  await end.click();
  await expect(dock).toBeHidden();
  await page.goto('/history');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(bar).toBeHidden();
});

// #2731: the details page shows what was done, not where the timer is. Starting the timer partway
// ticks none of the sets before it, and a set logged in the logger shows as Logged.
test('the details page ticks no set before where the timer started, and marks a set logged in the logger', async ({
  page,
  request,
}) => {
  // The mock keeps the sets logged in workout 1, and lists them in the workout as the API does.
  await request.get(`${MOCK_API}/__reset?withGroups=true`);
  await page.goto('/macrocycle/1/workout/1/detail');
  const startSet2 = page.getByRole('button', { name: 'Start timer at Squat Set 2' });
  const squat = page.getByRole('button', { name: /^Squat .*working$/ });
  await clickOnceHydrated(squat, startSet2);
  const row = (label: string) => page.locator('[class*="setRow"]').filter({ hasText: new RegExp(`^${label}`) }).first();

  // Starting at Set 2 leaves the warm-ups and Set 1, which weren't done, unticked.
  const dock = page.getByRole('button', { name: 'Expand timer' });
  await startSet2.click();
  await expect(dock).toBeVisible();
  await expect(row('Set 2')).toHaveAttribute('aria-current', 'step');
  await expect(page.locator('[class*="setRowDone"]')).toHaveCount(0);

  await page.goto('/macrocycle/1/workout/1');
  await page.getByRole('button', { name: 'Go to Squat' }).click();
  const sets = page.getByRole('region', { name: 'Working sets' });
  await expect(sets.getByLabel('Weight in lbs').first()).not.toHaveValue('');
  const posted = page.waitForRequest((req) => req.method() === 'POST' && req.url().endsWith('/lift-records'));
  await sets.getByRole('button', { name: 'Log' }).first().click();
  expect((await posted).postDataJSON()).toMatchObject({ lift: 'Squat', setNum: 1 });

  // A logged set makes the workout done, so its page has no timer, and lists what was logged.
  await page.goto('/macrocycle/1/workout/1/detail');
  await squat.click();
  await expect(row('Set 1')).toContainText('Logged');
  await expect(row('Set 2')).not.toContainText('Logged');
  await expect(row('Warm-up 1')).not.toContainText('Logged');
});

test('start a timed workout — dock appears, expands, pauses and ends', async ({ page }) => {
  await page.goto('/macrocycle/1/workout/1/detail');

  // The timed plan is summarised before anything starts.
  await expect(page.getByText(/Timed plan: \d+ sets · \d+:\d{2} including rest/)).toBeVisible();

  const dock = page.getByRole('button', { name: 'Expand timer' });
  await expect(dock).toBeHidden();

  // The first click after a load can come before hydration and be lost (#2718).
  await clickOnceHydrated(page.getByRole('button', { name: '▶ Start timed workout' }), dock);
  await expect(page.getByRole('timer').first()).toBeVisible();

  // Expand into the full-screen sheet.
  await dock.click();
  const sheet = page.getByRole('dialog', { name: 'Workout timer' });
  await expect(sheet).toBeVisible();
  await expect(sheet.getByText(/Before workout set \d+ of \d+/)).toBeVisible();

  // Pause and resume from inside the sheet. The first phase is a minute long; once it has
  // counted down, Reset restarts it at the full minute and stays paused (#2187).
  await expect(sheet.getByRole('timer')).not.toHaveText('1:00');
  await sheet.getByRole('button', { name: 'Pause' }).click();
  await expect(sheet.getByRole('button', { name: 'Resume' })).toBeVisible();
  await sheet.getByRole('button', { name: 'Reset countdown' }).click();
  await expect(sheet.getByRole('timer')).toHaveText('1:00');
  await expect(sheet.getByRole('button', { name: 'Resume' })).toBeVisible();
  await sheet.getByRole('button', { name: 'Resume' }).click();
  await expect(sheet.getByRole('button', { name: 'Pause' })).toBeVisible();

  // Escape collapses the sheet but leaves the session running.
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();
  await expect(dock).toBeVisible();

  // Ending the session removes the dock entirely.
  await dock.click();
  await page.getByRole('dialog').getByRole('button', { name: 'End timer' }).click();
  await expect(page.getByRole('dialog')).toBeHidden();
  await expect(dock).toBeHidden();
});

// #1923: the dock is fixed over the bottom of the page, so the page's last action must scroll clear of it.
test('the page scrolls its last action clear of the dock on a phone, and adds no space without it', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/macrocycle/1/workout/1/detail');
  const bodyPadding = () => page.evaluate(() => getComputedStyle(document.body).paddingBottom);
  const last = page.getByRole('button', { name: /Mark as Skipped|Undo Skip/ });
  await expect(last).toBeVisible();
  expect(await bodyPadding()).toBe('0px');

  const dockButton = page.getByRole('button', { name: 'Expand timer' });
  // The first click after a load can come before hydration and be lost (#2718).
  await clickOnceHydrated(page.getByRole('button', { name: '▶ Start timed workout' }), dockButton);
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));

  // The dock is the expand button's grandparent: the fixed bar around its row.
  const dockTop = (await dockButton.locator('xpath=../..').boundingBox())?.y;
  const lastBox = await last.boundingBox();
  expect(dockTop).toBeDefined();
  expect(lastBox).not.toBeNull();
  expect((lastBox?.y ?? Infinity) + (lastBox?.height ?? 0)).toBeLessThanOrEqual(dockTop ?? 0);

  // By keyboard: at phone width the dev server's overlay badge sits over the dock's corner and
  // takes the pointer.
  await dockButton.press('Enter');
  await page.getByRole('dialog').getByRole('button', { name: 'End timer' }).press('Enter');
  await expect(dockButton).toBeHidden();
  expect(await bodyPadding()).toBe('0px');
});

// #2805: on a phone a tap aimed at the bar's buttons landed on another control, as they moved
// between phases. The main button, and Pause beside it, stay put through prep, set, rest and paused.
test('the phone timer bar keeps its main button and Pause in place across phases', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto('/macrocycle/1/workout/1/detail');
  const bar = page.getByRole('region', { name: 'Workout timer' });
  // Partway in, as the tester did. The lifts start collapsed, so the hint says to open one first;
  // one tap on the lift then shows its sets' ▶. The first click after a load can come before
  // hydration and be lost (#2718).
  await expect(page.getByText(/^Open a lift, then/)).toBeVisible();
  const play = page.getByRole('button', { name: /^Start timer at .+ Set 2$/ }).first();
  await clickOnceHydrated(page.getByRole('button', { name: /warm-up/ }).first(), play);
  await play.click();
  const main = bar.getByRole('button').last();
  const pause = bar.getByRole('button', { name: /^(Pause|Resume)$/ });
  const boxes: { phase: string; main: DOMRect; pause: DOMRect }[] = [];
  const measure = async (phase: string) => {
    // The bar slides in when it appears; measure where it comes to rest.
    await bar.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished.catch(() => undefined))));
    const [m, p] = [await main.boundingBox(), await pause.boundingBox()];
    if (!m || !p) throw new Error(`no box at ${phase}`);
    boxes.push({ phase, main: m as DOMRect, pause: p as DOMRect });
  };

  await expect(main).toHaveText(/Skip prep/);
  await measure('prep');
  await main.click();
  await expect(main).toHaveText(/End set/);
  await measure('set');
  await main.click();
  await expect(main).toHaveText(/Skip rest/);
  await measure('rest');
  await pause.click();
  await expect(pause).toHaveText('Resume');
  await measure('rest, paused');
  await pause.click();
  await expect(pause).toHaveText('Pause');
  await measure('rest, resumed');

  const [first] = boxes;
  for (const b of boxes) {
    for (const key of ['main', 'pause'] as const) {
      for (const edge of ['x', 'y', 'width', 'height'] as const) {
        expect(Math.abs(b[key][edge] - first[key][edge]), `${key} ${edge} at ${b.phase}`).toBeLessThanOrEqual(2);
      }
    }
  }
});

test('start the timer at a chosen set from the lift list', async ({ page }) => {
  await page.goto('/macrocycle/1/workout/1/detail');

  // The set rows sit in a `display: none` panel until the lift is expanded, so
  // the play control is not actionable before this click, which can come before hydration (#2718).
  const play = page.getByRole('button', { name: /^Start timer at .+ Set 1$/ }).first();
  await clickOnceHydrated(page.getByRole('button', { name: /warm-up/ }).first(), play);
  await play.click();

  await expect(page.getByRole('button', { name: 'Expand timer' })).toBeVisible();
  // The set the timer is working through is marked as the active row.
  await expect(page.locator('[class*="setRowActive"]').first()).toBeVisible();
});

// #3065: a set's ▶ restarts from a chosen set, and the dock's Restart button redoes the set just done.
test('restart from a chosen set with its ▶, and redo the set just done from its rest', async ({ page }) => {
  await page.goto('/macrocycle/1/workout/1/detail');
  const startSet1 = page.getByRole('button', { name: 'Start timer at Squat Set 1' });
  const startSet2 = page.getByRole('button', { name: 'Start timer at Squat Set 2' });
  await clickOnceHydrated(page.getByRole('button', { name: /^Squat .*working$/ }), startSet2);
  const row = (label: string) => page.locator('[class*="setRow"]').filter({ hasText: new RegExp(`^${label}`) }).first();

  await startSet2.click();
  await expect(row('Set 2')).toHaveAttribute('aria-current', 'step');
  // Back to a set the timer passed: the ▶ starts it there.
  await startSet1.click();
  await expect(row('Set 1')).toHaveAttribute('aria-current', 'step');

  await page.getByRole('button', { name: 'Expand timer' }).click();
  const sheet = page.getByRole('dialog', { name: 'Workout timer' });
  await sheet.getByRole('button', { name: /^Skip prep/ }).click();
  await sheet.getByRole('button', { name: /^End set/ }).click();
  // A whole word: the Restart button's own label starts with "Rest".
  await expect(sheet).toContainText(/\bRest\b/);
  // On Set 1's rest the button names the set it redoes; it acts at once, with no confirmation.
  await sheet.getByRole('button', { name: 'Restart Set 1' }).click();
  await expect(sheet).toContainText('Get ready: Set 1');
});

test('the countdown survives a reload — the run is picked up again', async ({ page }) => {
  await page.goto('/macrocycle/1/workout/1/detail');
  // The first click after a load can come before hydration and be lost (#2718).
  await clickOnceHydrated(
    page.getByRole('button', { name: '▶ Start timed workout' }),
    page.getByRole('button', { name: 'Expand timer' }),
  );

  await page.reload();

  // The persisted run belongs to this workout, so the dock comes straight back.
  await expect(page.getByRole('button', { name: 'Expand timer' })).toBeVisible();
});

// ---------------------------------------------------------------------------
// Timer page
// ---------------------------------------------------------------------------

test('the timer page shows the live dial and the session queue', async ({ page }) => {
  await page.goto('/macrocycle/1/workout/1/timer');

  await expect(page.getByRole('tab', { name: 'Timer' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(page.getByText('Ready')).toBeVisible();
  await expect(page.getByText(/\d+ timed sets · \d+:\d{2} estimated/)).toBeVisible();

  const start = page.getByRole('button', { name: 'Start', exact: true });
  await expect(start).toBeEnabled();
  // The first click after a load can come before hydration and be lost (#2718).
  // Pause shows, disabled, before the run starts, so only an enabled Pause says Start landed.
  await clickOnceHydrated(start, page.getByRole('button', { name: 'Pause', disabled: false }));

  await expect(page.getByText(/Before workout set \d+ of \d+/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Pause' })).toBeEnabled();
});

// #2496/#2497: at 320 px the run line stays in view while a rest is changed, and a lift's
// name doesn't run into its status.
test('at 320 px the Settings tab keeps the run in view and lift rows readable', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto('/macrocycle/1/workout/1/timer');
  // The first click after a load can come before hydration and be lost (#2718).
  await clickOnceHydrated(
    page.getByRole('button', { name: 'Start', exact: true }),
    page.getByRole('button', { name: 'Pause', disabled: false }),
  );
  await page.getByRole('tab', { name: 'Settings' }).click();

  await page.getByRole('textbox', { name: 'Between working sets' }).first().scrollIntoViewIfNeeded();
  const line = await page.getByRole('button', { name: /^Back to the timer/ }).boundingBox();
  expect(line).not.toBeNull();
  expect(line?.y ?? -1).toBeGreaterThanOrEqual(0);
  expect((line?.y ?? 0) + (line?.height ?? 0)).toBeLessThanOrEqual(640);
  // A field scrolled into view stops above the pinned line, not under it (WCAG 2.4.11).
  const padding = await page.evaluate(() => getComputedStyle(document.documentElement).scrollPaddingBottom);
  expect(parseFloat(padding)).toBeGreaterThan(0);

  const rows = page.locator('[aria-controls^="override-"]');
  expect(await rows.count()).toBeGreaterThan(0);
  for (const row of await rows.all()) {
    const [name, status] = await Promise.all(
      [0, 1].map((i) => row.locator('span').nth(i + 1).evaluate((el) => {
        // The text's own extent, which overflows its box when it can't wrap.
        const range = document.createRange();
        range.selectNodeContents(el);
        const r = range.getBoundingClientRect();
        return { left: r.left, right: r.right };
      })),
    );
    expect(name?.right ?? Infinity).toBeLessThanOrEqual(status?.left ?? -Infinity);
  }
});

test('timer settings persist and change the plan estimate', async ({ page }) => {
  await page.goto('/macrocycle/1/workout/1/timer');

  const estimate = page.getByText(/\d+ timed sets · \d+:\d{2} estimated/);
  const before = await estimate.textContent();

  const settings = page.getByRole('tab', { name: 'Settings' });
  const heavy = page.getByRole('radio', { name: 'Heavy day' });
  // The first click after a load or reload can come before hydration and be lost (#2715).
  await clickOnceHydrated(settings, heavy);
  await heavy.click();

  // Reload: the preset was written to localStorage, so it survives.
  await page.reload();
  await clickOnceHydrated(settings, heavy);
  await expect(heavy).toBeChecked();

  await page.getByRole('tab', { name: 'Timer' }).click();
  await expect(estimate).not.toHaveText(before ?? '');
});

test('sound settings persist across a reload (#1584)', async ({ page }) => {
  await page.goto('/macrocycle/1/workout/1/timer');
  const settings = page.getByRole('tab', { name: 'Settings' });
  const restEnd = page.getByRole('combobox', { name: 'Rest end sound' });
  // The first click after a load or reload can come before hydration and be lost (#2715).
  await clickOnceHydrated(settings, restEnd);

  await restEnd.selectOption('chime');
  await page.getByRole('button', { name: 'Increase Rest countdown' }).click();
  await page.getByRole('button', { name: 'Preview Rest end sound' }).click();

  await page.reload();
  await clickOnceHydrated(settings, restEnd);
  await expect(restEnd).toHaveValue('chime');
  await expect(page.getByRole('status', { name: 'Rest countdown' })).toHaveText('4 s');
});

// #2712: each phase is said aloud as it starts, and the voice settings survive a reload. The
// browser's voice is replaced by a recorder, so the test reads what would have been said.
test('the timer says each phase aloud, and the voice settings persist', async ({ page }) => {
  await page.addInitScript(() => {
    const said: string[] = [];
    (window as unknown as { __said: string[] }).__said = said;
    class Utterance {
      volume = 1;
      constructor(public text: string) {}
    }
    Object.defineProperty(window, 'SpeechSynthesisUtterance', { configurable: true, value: Utterance });
    Object.defineProperty(window, 'speechSynthesis', {
      configurable: true,
      // One voice, as a browser with voice data installed has; with none the timer only beeps.
      value: Object.assign(new EventTarget(), {
        speak: (u: Utterance) => said.push(u.text),
        cancel: () => undefined,
        getVoices: () => [{ name: 'English' }],
      }),
    });
  });
  const said = () => page.evaluate(() => (window as unknown as { __said: string[] }).__said);

  await page.goto('/macrocycle/1/workout/1/timer');
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  // This workout opens on an activation drill: "Squat, Hip Airplane".
  await expect.poll(said).toEqual([expect.stringMatching(/^Squat, /)]);
  await page.getByRole('button', { name: /^(End set|Skip prep|Skip activation)$/ }).click();
  // Each phase is said once, as it starts.
  await expect.poll(async () => (await said()).length).toBe(2);

  const settings = page.getByRole('tab', { name: 'Settings' });
  const name = page.getByRole('radio', { name: 'Phase name' });
  await clickOnceHydrated(settings, name);
  await name.click();
  await page.getByRole('button', { name: 'Preview voice' }).click();
  await expect.poll(async () => (await said()).at(-1)).toBe('Get ready');
  await page.getByRole('switch', { name: 'Keep the beep' }).click();

  await page.reload();
  await clickOnceHydrated(settings, name);
  await expect(name).toBeChecked();
  await expect(page.getByRole('switch', { name: 'Keep the beep' })).not.toBeChecked();
  await expect(page.getByRole('slider', { name: 'Volume' })).toHaveValue('100');
});

// #2399: both links say Timer settings, so both open the Settings tab.
test('Timer settings opens the Settings tab, from the workout page and from the sheet', async ({ page }) => {
  const settingsTab = page.getByRole('tab', { name: 'Settings' });
  await page.goto('/macrocycle/1/workout/1/detail');
  await page.getByRole('link', { name: 'Timer settings' }).click();
  await expect(settingsTab).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('heading', { name: 'Timer settings' })).toBeVisible();

  await page.goto('/macrocycle/1/workout/1/detail');
  // The first click after a load can come before hydration and be lost (#2718).
  await clickOnceHydrated(
    page.getByRole('button', { name: '▶ Start timed workout' }),
    page.getByRole('button', { name: 'Expand timer' }),
  );
  await page.getByRole('button', { name: 'Expand timer' }).click();
  await page.getByRole('dialog').getByRole('link', { name: 'Timer settings' }).click();
  await expect(settingsTab).toHaveAttribute('aria-selected', 'true');

  // Switching tabs updates the address, so a reload or Back returns to the tab left.
  const timerTab = page.getByRole('tab', { name: 'Timer' });
  await timerTab.click();
  await expect(page).toHaveURL(/\/timer$/);
  await page.reload();
  await expect(timerTab).toHaveAttribute('aria-selected', 'true');
  // The first click after a reload can come before hydration and be lost (#2718).
  await clickOnceHydrated(settingsTab, page.getByRole('heading', { name: 'Timer settings' }));
  await expect(page).toHaveURL(/\/timer\?tab=settings$/);
  // The run started from the sheet shows here, with its time left, and leads back (#2496).
  const runLine = page.getByRole('button', { name: /^Back to the timer, .+, \d+:\d\d left$/ });
  await expect(runLine).toBeVisible();
  await runLine.click();
  await expect(timerTab).toHaveAttribute('aria-selected', 'true');
  await settingsTab.click();
  // Back over the in-page link, with the page still open.
  await page.getByRole('link', { name: 'Per-lift overrides' }).click();
  await timerTab.click();
  await page.goBack();
  await expect(page).toHaveURL(/\/timer\?tab=settings$/);
  await expect(settingsTab).toHaveAttribute('aria-selected', 'true');
  await page.getByRole('link', { name: /Workout \d+ · Week \d+/ }).click();
  await expect(page).toHaveURL(/\/detail$/);
  await page.goBack();
  await expect(settingsTab).toHaveAttribute('aria-selected', 'true');
  await timerTab.click();
  await page.getByRole('link', { name: /Workout \d+ · Week \d+/ }).click();
  await expect(page).toHaveURL(/\/detail$/);
  await page.goBack();
  await expect(timerTab).toHaveAttribute('aria-selected', 'true');

  await page.goto('/macrocycle/1/workout/1/timer');
  await expect(page.getByRole('tab', { name: 'Timer' })).toHaveAttribute('aria-selected', 'true');
});

test('the timer page links back to the workout detail page', async ({ page }) => {
  await page.goto('/macrocycle/1/workout/1/timer');

  await page.getByRole('link', { name: /Workout \d+ · Week \d+/ }).click();
  await expect(page).toHaveURL(/\/macrocycle\/1\/workout\/1\/detail$/);
});

// ---------------------------------------------------------------------------
// Activation (#960)
// ---------------------------------------------------------------------------

test('an activation the program names appears in the plan and the queue', async ({ page }) => {
  // The mock spec gives squat `activation: 'Hip Airplane'` and leaves the other
  // three lifts on the legacy `'none'` placeholder.
  await page.goto('/macrocycle/1/workout/1/detail');

  // The first click after a load can come before hydration and be lost (#2718).
  await clickOnceHydrated(page.getByRole('button', { name: /warm-up/ }).first(), page.getByText('Hip Airplane'));

  await page.goto('/macrocycle/1/workout/1/timer');

  const queueRow = page.getByRole('listitem').filter({ hasText: 'Hip Airplane' });
  await expect(queueRow).toHaveCount(1);
  await expect(queueRow).toContainText('Activation');

  // It opens the session rather than replacing the first set's setup countdown.
  //
  // Asserted on the DIAL, not page-wide: the session-queue list already contains
  // an "Activation" badge before the click, so a page-wide match would pass even
  // if Start landed on the prep. The dial's sub-label is the movement name only
  // while the activation is the live phase (`phaseSubLabel` returns
  // `phase.set.setLabel` for it), so this can actually fail.
  // The first click after a load can come before hydration and be lost (#2718).
  await clickOnceHydrated(
    page.getByRole('button', { name: 'Start', exact: true }),
    page.getByRole('button', { name: 'Pause', disabled: false }),
  );
  const dial = page.getByRole('timer').locator('xpath=ancestor::div[1]');
  await expect(dial).toContainText('Activation');
  await expect(dial).toContainText('Hip Airplane');
});

test('a lift change gives a minute to set up after the activation, before the first warm-up (#3064)', async ({ page }) => {
  // spec: rule-326
  await page.goto('/macrocycle/1/workout/1/timer');
  await clickOnceHydrated(
    page.getByRole('button', { name: 'Start', exact: true }),
    page.getByRole('button', { name: 'Pause', disabled: false }),
  );
  const dial = page.getByRole('timer').locator('xpath=ancestor::div[1]');
  await expect(dial).toContainText('Hip Airplane');

  await page.getByRole('button', { name: 'Skip activation' }).click();
  await expect(dial).toContainText('Lift change');
  await expect(dial).toContainText(/Load the bar for Squat: Warm-up.1/);
  // A minute, already counting down.
  await expect(page.getByRole('timer')).toHaveText(/^(1:00|0:[3-5]\d)$/);

  await page.getByRole('button', { name: 'Skip lift change' }).click();
  await expect(dial).toContainText('Prepare');
});

test('a legacy activation placeholder produces no phase', async ({ page }) => {
  await page.goto('/macrocycle/1/workout/1/timer');

  // 'none' is a classification placeholder, not a movement — rendering it would
  // put "Activation · none" on the dial for three of the four lifts. Scoped to
  // the queue and exact: a page-wide substring match would also hit any future
  // copy containing "none" ("None", "nonexistent") and pass for the wrong reason.
  const queue = page.getByRole('listitem');
  await expect(queue.filter({ hasText: /^none$/ })).toHaveCount(0);
  await expect(queue.filter({ hasText: 'Activation' })).toHaveCount(1);
});

// ---------------------------------------------------------------------------
// Focus work (#1060)
// ---------------------------------------------------------------------------
//
// `withFocus` plans one Shoulders focus block of three lifts, three sets each, on
// its own 0:10 setup / 0:45 set / 1:00 rest timer, placed after the planned lifts.

test.describe('focus work in the timed workout', () => {
  test.beforeEach(async ({ request }) => {
    await request.get(`${MOCK_API}/__reset?withFocus=true`);
  });

  test('the session queue runs the focus lifts after the planned lifts, on their own timer', async ({ page }) => {
    await page.goto('/macrocycle/1/workout/1/timer');

    const queue = page.getByRole('listitem');
    await expect(queue.filter({ hasText: 'Arnold Press' }).first()).toBeVisible();
    const rows = await queue.allTextContents();
    const indexesOf = (pattern: RegExp) => rows.flatMap((row, index) => (pattern.test(row) ? [index] : []));
    const planned = indexesOf(/squat|deadlift/i);
    const focusRows = indexesOf(/Lateral Raise|Face Pull|Arnold Press/);
    expect(planned.length).toBeGreaterThan(0);
    expect(Math.min(...focusRows)).toBeGreaterThan(Math.max(...planned));

    // A focus set runs 0:45 and rests 1:00, as its focus block says, not the preset's
    // 1:00 set and 4:00 rest. The lift change before it (#3064) is the preset's 1:00 too.
    const raise = queue.filter({ hasText: 'Lateral Raise' });
    await expect(raise.filter({ hasText: '0:45' })).toHaveCount(3);
    await expect(raise.filter({ hasText: '1:00' }).filter({ hasNotText: 'Lift change' })).toHaveCount(3);
    await expect(raise.filter({ hasText: 'Lift change' })).toHaveCount(1);
  });

  test('a focus lift’s ▶ starts the timer on that set', async ({ page }) => {
    await page.goto('/macrocycle/1/workout/1/detail');

    const focus = page.getByRole('region', { name: 'Focus work' });
    const play = focus.getByRole('button', { name: 'Start timer at Lateral Raise Set 2' });
    // Expand the lift; retried, since a click before hydration is lost.
    await expect(async () => {
      if (!(await play.isVisible())) await focus.getByRole('button', { name: /^Lateral Raise/ }).click();
      await expect(play).toBeVisible({ timeout: 1_000 });
    }).toPass({ timeout: 20_000 });
    await play.click();

    const dock = page.getByRole('button', { name: 'Expand timer' });
    await expect(dock).toBeVisible();
    await expect(page.getByText(/^Lateral Raise — /)).toBeVisible();
    // The set the timer is on is marked in the focus lift's own list.
    await expect(focus.locator('[class*="setRowActive"]')).toContainText('Set 2');
  });
});
