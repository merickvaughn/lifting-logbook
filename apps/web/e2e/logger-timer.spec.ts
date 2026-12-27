import { test, expect, clickOnceHydrated, type Page } from './fixtures';

// Mock API base. Host pinned to 127.0.0.1 (not localhost): IPv4-only dev servers + Windows
// localhost -> ::1 (#741). The PORT is injected per-run by playwright.config.ts (#746).
const MOCK_API = process.env.PLAYWRIGHT_MOCK_API_URL ?? 'http://127.0.0.1:3004';

// The timer runs in the workout logger (#2709): a lifter starts it at a set, logs the reps actually
// done beside its countdown, and a run started on the details page carries over to the logger.

test.beforeEach(async ({ request }) => {
  await request.get(`${MOCK_API}/__reset`);
});

/** The dock's phase and the set it names, as "<phase>|<sub-label>": what a lifter reads. */
async function dockPhase(page: Page): Promise<string> {
  const dock = page.getByRole('region', { name: 'Workout timer' });
  const phase = (await dock.locator('[class*="dockPhase"]').textContent()) ?? '';
  const sub = (await dock.locator('[class*="dockSub"]').textContent()) ?? '';
  return `${phase.trim()}|${sub.trim()}`;
}

test('runs the timer in the logger: start at a set, pause, skip, log the reps done, end (#2709)', async ({ page }) => {
  await page.goto('/macrocycle/1/workout/1');
  await page.getByRole('button', { name: 'Go to Squat' }).click();
  const sets = page.getByRole('region', { name: 'Working sets' });
  const dock = page.getByRole('region', { name: 'Workout timer' });
  await expect(dock).toBeHidden();

  await sets.getByRole('button', { name: 'Start timer at set 1' }).click();
  await expect(dock).toBeVisible();
  await expect(sets.locator('li[aria-current="step"]')).toContainText('Set 1');

  await dock.getByRole('button', { name: 'Pause' }).click();
  await dock.getByRole('button', { name: 'Resume' }).click();
  // Get ready, then the set, then its rest, which says what's up next.
  await dock.getByRole('button', { name: /^(End set|Skip prep|Skip activation)$/ }).click();
  await dock.getByRole('button', { name: /^(End set|Skip prep|Skip activation)$/ }).click();
  await expect(dock).toContainText(/Up next/i);

  // The reps actually done, logged as an untimed set is, while the rest counts down.
  const reps = sets.getByLabel('Set 1 reps');
  await reps.fill('4');
  await sets.getByRole('button', { name: 'Log set 1' }).click();
  await expect(sets.getByText(/× 4$/).first()).toBeVisible();
  await expect(dock).toBeVisible();

  await dock.getByRole('button', { name: 'End timer' }).click();
  await expect(dock).toBeHidden();
});

// The app counts a workout done once a set is logged, and the details page stops timing it then; the
// logger keeps its timer, so logging a set mid-run neither ends it nor resets the logger.
test('the timer keeps running after a set is logged, on a workout that then counts as done (#2709)', async ({ page, request }) => {
  await request.get(`${MOCK_API}/__reset?withJourney=true`);
  await page.goto('/macrocycle/1/workout/1');
  // The journey's workouts plan chin-ups, so the day asks for body weight first.
  await page.getByLabel('Body weight (lbs)').fill('180');
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('button', { name: 'Go to Squat' }).click();
  const sets = page.getByRole('region', { name: 'Working sets' });
  const dock = page.getByRole('region', { name: 'Workout timer' });
  await sets.getByRole('button', { name: 'Start timer at set 1' }).click();
  await expect(dock).toBeVisible();

  await sets.getByRole('button', { name: 'Log set 1' }).click();
  await expect(sets.getByRole('button', { name: 'Edit set 1' })).toBeVisible();
  // Logging the set the timer is on starts its rest, which leads to set 2 (the owner's decision).
  await expect(dock).toContainText(/Up next/i);
  await expect(sets.locator('li[aria-current="step"]')).toContainText('Set 2');
  // The page as the server now renders it, with a set logged: the run is still here.
  await page.reload();
  // The first click after a reload can land before hydration and be lost (#2656).
  await clickOnceHydrated(
    page.getByRole('button', { name: 'Go to Squat' }),
    sets.getByRole('button', { name: 'Start timer at set 2' }),
  );
  await expect(dock).toBeVisible();
  await expect(sets.locator('li[aria-current="step"]')).toContainText('Set 2');
});

// After a reload the saved run takes a moment to read; a ▶ tapped meanwhile waits for it and keeps
// a run it restores, rather than starting over at Prepare (#2900).
test('a ▶ tapped at once after a reload keeps the run going (#2900)', async ({ page }) => {
  await page.goto('/macrocycle/1/workout/1');
  await page.getByRole('button', { name: 'Go to Squat' }).click();
  const sets = page.getByRole('region', { name: 'Working sets' });
  const dock = page.getByRole('region', { name: 'Workout timer' });
  await sets.getByRole('button', { name: 'Start timer at set 1' }).click();
  // Past Get ready and the set, to its rest.
  await dock.getByRole('button', { name: /^(End set|Skip prep|Skip activation)$/ }).click();
  await dock.getByRole('button', { name: /^(End set|Skip prep|Skip activation)$/ }).click();
  await expect(dock).toContainText(/Up next/i);

  // Reloaded open at Squat, and ▶ tapped in the gap: once React handles the button but before the
  // bar is back. The gap is a few event-loop turns, too short for a click from the test, so the
  // check and the tap run in the page, in one turn; a reload that missed it is tried again.
  // (▶ tapped after the bar is back restarts at that set, by design.)
  let tapped = false;
  for (let attempt = 0; attempt < 5 && !tapped; attempt++) {
    await page.goto('/macrocycle/1/workout/1?lift=Squat', { waitUntil: 'commit' });
    tapped = await page.evaluate(
      () =>
        new Promise<boolean>((resolve) => {
          const channel = new MessageChannel();
          const deadline = Date.now() + 30_000;
          channel.port1.onmessage = () => {
            const play = document.querySelector<HTMLButtonElement>('button[aria-label="Start timer at set 1"]');
            const wired = play !== null && Object.keys(play).some((k) => k.startsWith('__reactProps'));
            if (document.querySelector('section[aria-label="Workout timer"]')) return resolve(false);
            if (wired) {
              play.click();
              return resolve(true);
            }
            if (Date.now() > deadline) return resolve(false);
            channel.port2.postMessage(null);
          };
          channel.port2.postMessage(null);
        }),
    );
  }
  expect(tapped, 'a tap landed before the saved run was read').toBe(true);

  await expect(dock).toContainText(/Up next/i);
  expect(await dockPhase(page)).not.toMatch(/^Get ready/);
  await expect(sets.locator('li[aria-current="step"]')).toContainText('Set 2');
});

test('a run started on the details page carries over to the logger, and back (#2709)', async ({ page }) => {
  await page.goto('/macrocycle/1/workout/1/detail');
  await page.getByRole('button', { name: /warm-up/ }).first().click();
  await page.getByRole('button', { name: /^Start timer at .+ Set 1$/ }).first().click();
  const dock = page.getByRole('region', { name: 'Workout timer' });
  await expect(dock).toBeVisible();
  await dock.getByRole('button', { name: 'Pause' }).click();
  const onDetails = await dockPhase(page);

  await page.getByRole('link', { name: 'Start Logging', exact: true }).click();
  await expect(page).toHaveURL(/\/macrocycle\/1\/workout\/1$/);
  await expect(dock).toBeVisible();
  expect(await dockPhase(page)).toBe(onDetails);
  await expect(page.getByRole('region', { name: 'Working sets' }).locator('li[aria-current="step"]')).toContainText('Set 1');

  // Moved on in the logger, the run is where the logger left it on the details page.
  await dock.getByRole('button', { name: /^(Skip|End set)/ }).first().click();
  const onLogger = await dockPhase(page);
  expect(onLogger).not.toBe(onDetails);
  await page.goto('/macrocycle/1/workout/1/detail');
  await expect(dock).toBeVisible();
  expect(await dockPhase(page)).toBe(onLogger);
});

// WCAG 2.2 SC 1.4.13: the icon button's name shows on keyboard focus, and Escape hides it without
// moving focus, since on a phone it covers the bar's lift line (#2730).
test("the paused bar's icon button shows its name on focus, and Escape hides it (#2730)", async ({ page }) => {
  await page.goto('/macrocycle/1/workout/1');
  await page.getByRole('button', { name: 'Go to Squat' }).click();
  await page.getByRole('region', { name: 'Working sets' }).getByRole('button', { name: 'Start timer at set 1' }).click();
  const dock = page.getByRole('region', { name: 'Workout timer' });
  await dock.getByRole('button', { name: 'Pause' }).click();
  // The icon comes just before Resume, so pausing moves neither Resume nor the main button (#2805).
  await dock.getByRole('button', { name: 'Resume' }).focus();
  await page.keyboard.press('Shift+Tab');
  const stay = dock.getByRole('button', { name: 'Skip prep, stay paused' });
  await expect(stay).toBeFocused();
  const tip = stay.locator('[data-tip]');
  await expect(tip).toBeVisible();
  await expect(tip).toHaveText('Skip prep, stay paused');

  await page.keyboard.press('Escape');
  await expect(tip).toBeHidden();
  await expect(stay).toBeFocused();
  // Shown again the next time it takes focus.
  await page.keyboard.press('Tab');
  await page.keyboard.press('Shift+Tab');
  await expect(tip).toBeVisible();

  // On hover, with focus elsewhere, Escape hides it too.
  await dock.getByRole('button', { name: 'Resume' }).focus();
  await stay.hover();
  await expect(tip).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(tip).toBeHidden();
  await expect(dock.getByRole('button', { name: 'Resume' })).toBeFocused();
});

/** The saved When a rest ends, as `countUp`; `undefined` when nothing is saved (the default, true). */
async function savedCountUp(page: Page): Promise<boolean | undefined> {
  return page.evaluate(() => JSON.parse(localStorage.getItem('ll.timer.v1') ?? '{}').settings?.behavior?.countUp);
}

// The bar's Auto next set flips When a rest ends for this workout only, and lasts through a reload
// (#2886). The saved setting is left alone.
test('Auto next set beside End timer holds for this workout, leaving Timer settings alone (#2886)', async ({ page }) => {
  // The bar's layout: at 1200 px and wider the dock is a column beside the sets instead (#3067).
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.goto('/macrocycle/1/workout/1');
  await page.getByRole('button', { name: 'Go to Squat' }).click();
  const sets = page.getByRole('region', { name: 'Working sets' });
  await sets.getByRole('button', { name: 'Start timer at set 1' }).click();
  const dock = page.getByRole('region', { name: 'Workout timer' });
  const auto = dock.getByRole('switch', { name: 'Auto next set' });
  await expect(auto).toHaveAttribute('aria-checked', 'false');
  // Just left of End timer, on the same row, and the phase line isn't squeezed into wrapping.
  // The dock slides in (dockIn), and each box is read at a different moment, so wait for the slide
  // to end first; read mid-slide, the switch sits below End timer (#3083).
  await dock.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
  const switchBox = await auto.boundingBox();
  const endBox = await dock.getByRole('button', { name: 'End timer' }).boundingBox();
  expect(switchBox && endBox).toBeTruthy();
  if (switchBox && endBox) {
    expect(switchBox.x + switchBox.width).toBeLessThanOrEqual(endBox.x);
    const middle = switchBox.y + switchBox.height / 2;
    expect(middle).toBeGreaterThan(endBox.y);
    expect(middle).toBeLessThan(endBox.y + endBox.height);
  }

  await auto.click();
  await expect(auto).toHaveAttribute('aria-checked', 'true');
  expect(await savedCountUp(page)).not.toBe(false);
  // Paused, the bar's widest, "Paused · Prepare" still takes one line.
  await dock.getByRole('button', { name: 'Pause' }).click();
  const phaseLine = dock.locator('[class*="dockPhase"]');
  await expect(phaseLine).toHaveText(/Paused/i);
  const lineHeight = await phaseLine.evaluate((el) => parseFloat(getComputedStyle(el).lineHeight) || 18);
  expect((await phaseLine.boundingBox())?.height).toBeLessThan(lineHeight * 1.5);

  await page.reload();
  await expect(dock.getByRole('switch', { name: 'Auto next set' })).toHaveAttribute('aria-checked', 'true');
  expect(await savedCountUp(page)).not.toBe(false);
});

test.describe('just wider than the two-row breakpoint', () => {
  test.use({ viewport: { width: 845, height: 800 } });

  // The narrowest one-row bar: paused, with Auto next set, every control sits on the time's row and
  // inside the screen (#2886).
  test('the paused bar fits on one row at 845 px (#2886)', async ({ page }) => {
    await page.goto('/macrocycle/1/workout/1');
    await page.getByRole('button', { name: 'Go to Squat' }).click();
    await page.getByRole('region', { name: 'Working sets' }).getByRole('button', { name: 'Start timer at set 1' }).click();
    const dock = page.getByRole('region', { name: 'Workout timer' });
    await dock.getByRole('button', { name: 'Pause' }).click();
    await expect(dock.getByRole('button', { name: 'Resume' })).toBeVisible();

    const time = await dock.getByRole('timer').boundingBox();
    const boxes = await dock.locator('[class*="dockSwitch"], [class*="dockBtns"] > button').evaluateAll((els) =>
      els.map((el) => {
        const r = el.getBoundingClientRect();
        return { name: el.getAttribute('aria-label') || el.textContent?.trim(), left: r.left, right: r.right, top: r.top, bottom: r.bottom };
      }),
    );
    expect(boxes).toHaveLength(5);
    expect(time).toBeTruthy();
    if (time) {
      const middle = time.y + time.height / 2;
      for (const box of boxes) {
        expect(box.left, `${box.name} left`).toBeGreaterThanOrEqual(0);
        expect(box.right, `${box.name} right`).toBeLessThanOrEqual(845);
        expect(box.top, `${box.name} on the time's row`).toBeLessThan(middle);
        expect(box.bottom, `${box.name} on the time's row`).toBeGreaterThan(middle);
      }
    }
  });
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true });

  // A phone's button row has no room for Auto next set while paused, so it ends the top row, beside
  // the time and above End timer (the owner's choice); the row's buttons stay on screen, a full touch
  // target tall, none over another (#2886).
  test('the paused bar puts Auto next set beside the time on a 375 px screen (#2886)', async ({ page }) => {
    await page.goto('/macrocycle/1/workout/1');
    await page.getByRole('button', { name: 'Go to Squat' }).click();
    await page.getByRole('region', { name: 'Working sets' }).getByRole('button', { name: 'Start timer at set 1' }).click();
    const dock = page.getByRole('region', { name: 'Workout timer' });
    await dock.getByRole('button', { name: 'Pause' }).click();
    await expect(dock.getByRole('button', { name: 'Resume' })).toBeVisible();

    const boxes = await dock.locator('[class*="dockBtns"] > button').evaluateAll((els) =>
      els.map((el) => {
        const r = el.getBoundingClientRect();
        return { name: el.getAttribute('aria-label') || el.textContent?.trim(), left: r.left, right: r.right, height: r.height };
      }),
    );
    const names = boxes.map((b) => b.name);
    expect(names[0]).toBe('End timer');
    expect(names[1]).toMatch(/, stay paused$/);
    expect(names[2]).toBe('Resume');
    expect(names).toHaveLength(4);

    const auto = await dock.getByRole('switch', { name: 'Auto next set' }).boundingBox();
    const time = await dock.getByRole('timer').boundingBox();
    const end = boxes[0];
    expect(auto && time && end).toBeTruthy();
    if (auto && time && end) {
      expect(auto.x, 'switch beside the time').toBeGreaterThanOrEqual(time.x + time.width);
      expect(auto.x + auto.width, 'switch on screen').toBeLessThanOrEqual(375);
      expect(auto.height, 'switch height').toBeGreaterThanOrEqual(44);
      expect(auto.y + auto.height, 'switch above End timer').toBeLessThanOrEqual(await dock
        .getByRole('button', { name: 'End timer' })
        .evaluate((el) => el.getBoundingClientRect().top));
    }
    boxes.forEach((box, i) => {
      expect(box.left, `${box.name} left`).toBeGreaterThanOrEqual(0);
      expect(box.right, `${box.name} right`).toBeLessThanOrEqual(375);
      expect(box.height, `${box.name} height`).toBeGreaterThanOrEqual(44);
      const before = boxes[i - 1];
      if (before) expect(box.left, `${box.name} after ${before.name}`).toBeGreaterThanOrEqual(before.right);
    });
  });

  // WCAG 2.2 target size (minimum): the Timer settings link was 87 × 21 px (#2730).
  test('every control in the expanded timer is at least 24 × 24 px, paused too (#2730)', async ({ page }) => {
    await page.goto('/macrocycle/1/workout/1');
    await page.getByRole('button', { name: 'Go to Squat' }).click();
    await page.getByRole('region', { name: 'Working sets' }).getByRole('button', { name: 'Start timer at set 1' }).click();
    const dock = page.getByRole('region', { name: 'Workout timer' });
    await dock.getByRole('button', { name: 'Pause' }).click();
    await dock.getByRole('button', { name: 'Expand timer' }).click();
    const sheet = page.getByRole('dialog', { name: 'Workout timer' });
    await expect(sheet.getByRole('tab', { name: 'Settings' })).toBeVisible();

    const controls = sheet.locator('button, a');
    const sizes = await controls.evaluateAll((els) =>
      els.map((el) => {
        const r = el.getBoundingClientRect();
        return { name: el.getAttribute('aria-label') || el.textContent?.trim(), width: r.width, height: r.height };
      }),
    );
    expect(sizes.length).toBeGreaterThan(5);
    for (const size of sizes) {
      expect(size.width, `${size.name} width`).toBeGreaterThanOrEqual(24);
      expect(size.height, `${size.name} height`).toBeGreaterThanOrEqual(24);
    }
  });
});

// #3067: the logger is the one workout screen. A timed workout starts from the dashboard, and the
// lifter logs each set on the screen the timer runs on.
test('Start timed workout on the dashboard runs the timer in the logger, where a set logs beside it (#3067)', async ({
  page,
}) => {
  await page.goto('/macrocycle/1');
  const timed = page.getByRole('region', { name: 'Up next' }).getByRole('link', { name: /^Start timed workout, up next, / });
  const href = (await timed.getAttribute('href')) ?? '';
  expect(href).toMatch(/^\/macrocycle\/1\/workout\/\d+\?timer=start$/);
  await timed.click();

  // The logger, with the timer running and the ask gone from the address.
  await expect(page).toHaveURL(new RegExp(`${href.replace(/\?.*$/, '')}$`));
  const dock = page.getByRole('region', { name: 'Workout timer' });
  await expect(dock.getByRole('button', { name: 'Pause' })).toBeEnabled();

  await page.getByRole('button', { name: /^Go to / }).first().click();
  const sets = page.getByRole('region', { name: 'Working sets' });
  await expect(sets.getByLabel(/^Set 1 .*weight/)).not.toHaveValue('');
  await sets.getByLabel('Set 1 reps').fill('4');
  // The logger the set is logged on stays the same page: the refresh after the save must not
  // remount it, as a page keyed by another address would.
  await sets.evaluate((el) => {
    (window as unknown as { loggedOn: Element }).loggedOn = el;
  });
  const posted = page.waitForRequest((req) => req.method() === 'POST' && req.url().endsWith('/lift-records'));
  await sets.getByRole('button', { name: 'Log set 1' }).click();
  const body = (await posted).postDataJSON();
  expect(body).toMatchObject({ setNum: 1, reps: 4 });
  expect(body.weight).toBeGreaterThan(0);
  await expect(sets.getByRole('button', { name: 'Edit set 1' })).toBeVisible();
  await page.waitForTimeout(1_500);
  expect(await page.evaluate(() => (window as unknown as { loggedOn: Element }).loggedOn.isConnected)).toBe(true);
  // Still the same screen, with the timer still going.
  await expect(page).toHaveURL(new RegExp(`${href.replace(/\?.*$/, '')}$`));
  await expect(dock).toBeVisible();

  // The start was asked for once: after the set's save refreshes the page, the address still has no
  // ask, so ending the timer and reloading doesn't start another run.
  await dock.getByRole('button', { name: 'End timer' }).click();
  await expect(dock).toBeHidden();
  await expect(page).toHaveURL(new RegExp(`${href.replace(/\?.*$/, '')}$`));
  await page.reload();
  await expect(page.getByRole('button', { name: /^Go to / }).first()).toBeVisible();
  await page.waitForTimeout(2_000);
  await expect(dock).toBeHidden();
});

// #3067: opened straight from the address (a bookmark, a typed link), the ask leaves it for good. On
// a full load Next's router used to write the address it loaded with back over the stripped one,
// so a set's refresh brought `?timer=start` back and a reload after End timer started a new run.
test('a loaded ?timer=start leaves the address for good, so a reload starts no second run (#3067)', async ({ page }) => {
  await page.goto('/macrocycle/1/workout/1?timer=start');
  const dock = page.getByRole('region', { name: 'Workout timer' });
  await expect(dock.getByRole('button', { name: 'Pause' })).toBeEnabled();
  await expect(page).toHaveURL(/\/macrocycle\/1\/workout\/1$/);

  await page.getByRole('button', { name: /^Go to / }).first().click();
  const sets = page.getByRole('region', { name: 'Working sets' });
  await expect(sets.getByLabel(/^Set 1 .*weight/)).not.toHaveValue('');
  const saved = page.waitForResponse((res) => res.request().method() === 'POST' && res.url().endsWith('/lift-records'));
  await sets.getByRole('button', { name: 'Log set 1' }).click();
  await saved;
  await expect(sets.getByRole('button', { name: 'Edit set 1' })).toBeVisible();
  await page.waitForTimeout(1_500);
  await expect(page).toHaveURL(/\/macrocycle\/1\/workout\/1$/);

  await dock.getByRole('button', { name: 'End timer' }).click();
  await expect(dock).toBeHidden();
  await page.reload();
  await expect(page.getByRole('button', { name: /^Go to / }).first()).toBeVisible();
  await page.waitForTimeout(2_000);
  await expect(dock).toBeHidden();
});

// #3067: at 1200 px and wider the dock becomes a column beside the sets, with the dial, the progress
// and the session queue, and the page needs no room kept clear at its foot.
test('at 1280 px the timer is a column beside the sets, not over them (#3067)', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/macrocycle/1/workout/1?timer=start');
  const dock = page.getByRole('region', { name: 'Workout timer' });
  await expect(dock.getByRole('button', { name: 'Pause' })).toBeEnabled();
  await page.getByRole('button', { name: 'Go to Squat' }).click();
  const sets = page.getByRole('region', { name: 'Working sets' });
  await expect(sets).toBeVisible();

  const [d, s] = [await dock.boundingBox(), await sets.boundingBox()];
  if (d === null || s === null) throw new Error('not on screen');
  expect(d.x).toBeGreaterThanOrEqual(s.x + s.width);
  expect(d.height).toBeGreaterThan(300);
  await expect(dock.getByText(/Before workout set \d+ of \d+/)).toBeVisible();
  await expect(dock.getByText('Session queue')).toBeVisible();
  expect(await page.evaluate(() => getComputedStyle(document.body).paddingBottom)).toBe('0px');
});
