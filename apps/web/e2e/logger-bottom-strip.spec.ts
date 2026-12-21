import { test, expect } from './fixtures';

// Mock API base. Host pinned to 127.0.0.1 (not localhost): IPv4-only dev servers + Windows
// localhost -> ::1 (#741). The PORT is injected per-run by playwright.config.ts (#746).
const MOCK_API = process.env.PLAYWRIGHT_MOCK_API_URL ?? 'http://127.0.0.1:3004';

// The logger's bottom strip ("Squat / Next: Deadlift") is fixed over the page. A set control tabbed
// to must not end up under it (WCAG 2.4.11 Focus Not Obscured, #2670), as the supplements page's
// selection bar is checked (#2378).

test.beforeEach(async ({ request }) => {
  await request.get(`${MOCK_API}/__reset`);
});

for (const viewport of [{ width: 1280, height: 800 }, { width: 375, height: 812 }]) {
  test(`a set control tabbed to is not hidden behind the bottom strip, at ${viewport.width}px (WCAG 2.4.11, #2670)`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.goto('/macrocycle/1/workout/1');
    await page.getByRole('button', { name: 'Go to Squat' }).click();
    const sets = page.getByRole('region', { name: 'Working sets' });
    await expect(sets.getByRole('button', { name: /^Log set \d+$/ }).first()).toBeVisible();
    const strip = page.locator('footer', { hasText: 'Next:' });
    await expect(strip).toBeVisible();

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
  });
}
