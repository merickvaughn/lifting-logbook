import { test, expect, type Locator, type Page } from './fixtures';

// Mock API base. Host pinned to 127.0.0.1 (not localhost): IPv4-only dev servers + Windows
// localhost -> ::1 (#741). The PORT is injected per-run by playwright.config.ts (#746).
const MOCK_API = process.env.PLAYWRIGHT_MOCK_API_URL ?? 'http://127.0.0.1:3004';

// The logger's bottom strip ("Squat / Next: Deadlift") is fixed over the page. A set control tabbed
// to must not end up under it (WCAG 2.4.11 Focus Not Obscured, #2670), as the supplements page's
// selection bar is checked (#2378). With the timer running in the logger (#2709), the strip sits on
// the timer's dock, and a control must clear both; from 1200px the dock is a column beside the sets
// instead (#3067), and the strip keeps to the bottom edge.

test.beforeEach(async ({ request }) => {
  await request.get(`${MOCK_API}/__reset`);
});

/** Tabs to each set control in turn from one parked half under the strip, and checks it clears it. */
async function checkControlsClearStrip(page: Page, sets: Locator, strip: Locator) {
  const controls = sets.locator('button:visible, input:visible');
  const count = await controls.count();
  expect(count).toBeGreaterThan(5);
  for (let i = 0; i < count; i += 1) {
    const target = controls.nth(i);
    // The hard case: a control inside the window but under the strip, which a browser doesn't
    // scroll to unless room is kept for the strip. Put it there, then Tab to it from the control
    // before it in the page's order.
    await target.evaluate((el) => {
      const stripEl = [...document.querySelectorAll('footer')].find((f) => f.textContent?.includes('Next:'));
      if (!stripEl) throw new Error('no bottom strip on the page');
      const stripBox = stripEl.getBoundingClientRect();
      const box = el.getBoundingClientRect();
      window.scrollBy(0, box.bottom - (stripBox.top + box.height / 2));
      const all = [...document.querySelectorAll<HTMLElement>('button, input, a[href], select, textarea, [tabindex]:not([tabindex="-1"])')];
      all[all.indexOf(el as HTMLElement) - 1].focus({ preventScroll: true });
    });
    await page.keyboard.press('Tab');
    await expect(target).toBeFocused();
    const name = (await target.getAttribute('aria-label')) ?? (await target.textContent()) ?? `control ${i}`;
    await expect
      .poll(async () => {
        const box = await target.boundingBox();
        const top = (await strip.boundingBox())?.y ?? 0;
        return box ? box.y + box.height - top : Infinity;
      }, { message: `${name.trim()} is under the bottom strip` })
      .toBeLessThanOrEqual(0);
  }
}

for (const viewport of [{ width: 1280, height: 800 }, { width: 375, height: 812 }]) {
  test(`a set control tabbed to is not hidden behind the bottom strip, at ${viewport.width}px (WCAG 2.4.11, #2670)`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.goto('/macrocycle/1/workout/1');
    await page.getByRole('button', { name: 'Go to Squat' }).click();
    const sets = page.getByRole('region', { name: 'Working sets' });
    await expect(sets.getByRole('button', { name: /^Log set \d+$/ }).first()).toBeVisible();
    const strip = page.locator('footer', { hasText: 'Next:' });
    await expect(strip).toBeVisible();

    await checkControlsClearStrip(page, sets, strip);
  });

  test(`with the timer running, the strip sits on the dock and a set control tabbed to clears both, at ${viewport.width}px (WCAG 2.4.11, #2709)`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.goto('/macrocycle/1/workout/1');
    await page.getByRole('button', { name: 'Go to Squat' }).click();
    const sets = page.getByRole('region', { name: 'Working sets' });
    await sets.getByRole('button', { name: 'Start timer at set 1' }).click();
    const dock = page.getByRole('region', { name: 'Workout timer' });
    await expect(dock).toBeVisible();
    const strip = page.locator('footer', { hasText: 'Next:' });
    await expect(strip).toBeVisible();

    if (viewport.width >= 1200) {
      // From 1200px the dock is a column beside the sets (#3067): the strip rests on the window's
      // bottom edge, and the column stays clear of it to the side.
      await expect
        .poll(async () => {
          const stripBox = await strip.boundingBox();
          const dockBox = await dock.boundingBox();
          if (!stripBox || !dockBox) return NaN;
          const bottomGap = Math.abs(Math.round(viewport.height - (stripBox.y + stripBox.height)));
          return bottomGap === 0 && stripBox.x + stripBox.width <= dockBox.x ? 0 : bottomGap || 1;
        })
        .toBe(0);
    } else {
      // The strip rests on the dock, so neither hides the other.
      await expect
        .poll(async () => {
          const stripBox = await strip.boundingBox();
          const dockBox = await dock.boundingBox();
          // Absolute, so a sub-pixel gap either way rounds to 0, not -0.
          return stripBox && dockBox ? Math.abs(Math.round(dockBox.y - (stripBox.y + stripBox.height))) : NaN;
        })
        .toBe(0);
    }

    await checkControlsClearStrip(page, sets, strip);
  });

  // A lifter goes back a lift as they go forward, from a ← at the strip's other end (#2880).
  test(`the strip's ← goes back a lift, and it and → keep their size beside the strip's text, at ${viewport.width}px (#2880)`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.goto('/macrocycle/1/workout/1');
    await page.getByRole('button', { name: 'Go to Squat' }).click();
    // The workout's two lifts: Squat has only →, Deadlift (the last) only ←.
    const strip = page.locator('main footer');
    const back = strip.getByRole('button', { name: /^Previous:/ });
    const forward = strip.getByRole('button', { name: /^Next:/ });
    const text = strip.locator(':scope > div');
    /** Each arrow is a 44px target, and ← the text and → sit left to right, clear of each other. */
    async function checkLayout() {
      const stripBox = await strip.boundingBox();
      const textBox = await text.boundingBox();
      if (!stripBox || !textBox) throw new Error('the strip has no box');
      let right = stripBox.x;
      for (const part of [back, text, forward]) {
        if ((await part.count()) === 0) continue;
        const box = await part.boundingBox();
        if (!box) throw new Error('a strip part has no box');
        if (part !== text) {
          expect(box.width).toBeGreaterThanOrEqual(44);
          expect(box.height).toBeGreaterThanOrEqual(44);
        }
        expect(box.x).toBeGreaterThanOrEqual(right);
        right = box.x + box.width;
      }
      expect(right).toBeLessThanOrEqual(stripBox.x + stripBox.width);
      // The room the page keeps for the strip still covers it.
      expect(stripBox.height).toBeLessThanOrEqual(96);
    }

    // Nothing to go back to from the first lift.
    await expect(forward).toHaveAccessibleName(/^Next: Deadlift$/i);
    await expect(back).toHaveCount(0);
    await checkLayout();

    await forward.click();
    await expect(back).toHaveAccessibleName('Previous: Squat');
    await checkLayout();

    // Pressed with Enter: under `next dev` the framework's own badge sits over the bottom-left corner
    // at 375px and takes the click. A production build has no badge.
    await back.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('heading', { level: 2, name: 'Squat' })).toBeFocused();
    await expect(back).toHaveCount(0);
  });

  // A lifter who taps, rather than tabs, reaches the next set's Log without scrolling (#2732).
  test(`when the timer moves on, the next set comes up clear of the dock and the strip, and a set in view stays put, at ${viewport.width}px (#2732)`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.goto('/macrocycle/1/workout/1');
    await page.getByRole('button', { name: 'Go to Squat' }).click();
    const sets = page.getByRole('region', { name: 'Working sets' });
    await sets.getByRole('button', { name: 'Start timer at set 1' }).click();
    const dock = page.getByRole('region', { name: 'Workout timer' });
    await expect(dock).toBeVisible();
    const strip = page.locator('footer', { hasText: 'Next:' });
    const logSet = (n: number) => sets.getByRole('button', { name: `Log set ${n}`, exact: true });
    /** How far the bottom of `target` is below the top of the strip (positive: under it). */
    const under = async (target: Locator) => {
      const box = await target.boundingBox();
      const top = (await strip.boundingBox())?.y ?? 0;
      return box ? box.y + box.height - top : Infinity;
    };

    // Set 1's Log just above the strip, so set 2's row is under the strip and the dock.
    await logSet(1).evaluate((el) => {
      const stripEl = [...document.querySelectorAll('footer')].find((f) => f.textContent?.includes('Next:'));
      if (!stripEl) throw new Error('no bottom strip on the page');
      window.scrollBy(0, el.getBoundingClientRect().bottom - stripEl.getBoundingClientRect().top + 4);
    });
    expect(await under(logSet(2))).toBeGreaterThan(0);

    await logSet(1).click();
    // A row is found by its label: a waiting row's "Log set 2 first" names another set (#2885).
    await expect(sets.getByRole('listitem').filter({ has: page.getByText(/^Set 2\b/) })).toHaveAttribute('aria-current', 'step');
    await expect.poll(() => under(logSet(2)), { message: 'set 2’s Log is under the bottom strip' }).toBeLessThanOrEqual(0);
    await expect(logSet(1)).toBeHidden();

    // Set 3 is already in view, well above the bars: logging set 2 brings it up without moving the
    // page. Measured at the call itself, since set 2's row shrinks once logged and the browser's
    // scroll anchoring moves the page for that, whatever this change does.
    await logSet(3).evaluate((el) => window.scrollBy(0, el.getBoundingClientRect().top - 120));
    expect(await under(logSet(3))).toBeLessThanOrEqual(0);
    await page.evaluate(() => {
      const calls: number[] = [];
      (window as unknown as { scrollCalls: number[] }).scrollCalls = calls;
      const original = Element.prototype.scrollIntoView;
      Element.prototype.scrollIntoView = function (this: Element, arg?: boolean | ScrollIntoViewOptions) {
        const y = window.scrollY;
        original.call(this, arg);
        calls.push(window.scrollY - y);
      };
    });
    const row3 = sets.getByRole('listitem').filter({ has: page.getByText(/^Set 3\b/) });
    await logSet(2).click();
    await expect(row3).toHaveAttribute('aria-current', 'step');
    await expect(logSet(2)).toBeHidden();
    expect(await page.evaluate(() => (window as unknown as { scrollCalls: number[] }).scrollCalls)).toEqual([0]);
    expect(await under(logSet(3))).toBeLessThanOrEqual(0);
  });
}
