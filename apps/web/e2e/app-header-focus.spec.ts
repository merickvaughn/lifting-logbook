import { test, expect } from './fixtures';

// Mock API base. Host pinned to 127.0.0.1 (not localhost): IPv4-only dev servers + Windows
// localhost -> ::1 (#741). The PORT is injected per-run by playwright.config.ts (#746).
const MOCK_API = process.env.PLAYWRIGHT_MOCK_API_URL ?? 'http://127.0.0.1:3004';

// The app's header is sticky at the top of every signed-in page. A control reached with Shift+Tab
// must not end up under it (WCAG 2.4.11 Focus Not Obscured, #2692). The header's height changes
// with the width: one row on a phone and at desktop, wrapped links in between.

test.beforeEach(async ({ request }) => {
  await request.get(`${MOCK_API}/__reset`);
});

const PAGES = [
  { path: '/macrocycle/1/workout/1', ready: 'Go to Squat' },
  { path: '/supplements', ready: '+ Add a pending item' },
];

// Before the script measures the header, as on a slow connection, the page still keeps room for it.
test.describe('before the page script runs', () => {
  test.use({ javaScriptEnabled: false });
  test('the page keeps room at the top for the header (#2692)', async ({ page }) => {
    await page.goto('/supplements');
    await expect(page.locator('header').first()).toBeVisible();
    const padding = await page.evaluate(() => getComputedStyle(document.documentElement).scrollPaddingTop);
    expect(parseFloat(padding)).toBeGreaterThanOrEqual(77);
  });
});

for (const viewport of [{ width: 1280, height: 800 }, { width: 768, height: 1024 }, { width: 375, height: 812 }]) {
  for (const { path, ready } of PAGES) {
    // spec: quality-17
    test(`a control reached with Shift+Tab is not hidden behind the header, on ${path} at ${viewport.width}px (WCAG 2.4.11, #2692)`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await page.goto(path);
      await expect(page.getByRole('button', { name: ready })).toBeVisible();
      const header = page.locator('header').first();

      const controls = page.locator('main').locator('button:visible, input:visible, a[href]:visible');
      const count = await controls.count();
      expect(count).toBeGreaterThan(5);
      // Every third control, from the second, keeps the run short on the long pages.
      let checked = 0;
      for (let i = 1; i < count - 1; i += 3) {
        const target = controls.nth(i);
        // The hard case: a control inside the window but under the header, which a browser doesn't
        // scroll to unless room is kept for the header. Put it there, then Shift+Tab to it from the
        // control after it in the page's order.
        const placed = await target.evaluate((el) => {
          const head = document.querySelector('header');
          if (!head) throw new Error('no header on the page');
          const box = el.getBoundingClientRect();
          window.scrollBy(0, box.top - head.getBoundingClientRect().bottom + box.height / 2);
          const all = [...document.querySelectorAll<HTMLElement>('button, input, a[href], select, textarea, [tabindex]:not([tabindex="-1"])')]
            .filter((c) => c.getClientRects().length > 0);
          const next = all[all.indexOf(el as HTMLElement) + 1];
          if (!next) return false;
          next.focus({ preventScroll: true });
          // Only a page that could scroll there puts the control under the header.
          return el.getBoundingClientRect().top < head.getBoundingClientRect().bottom;
        });
        if (!placed) continue;
        await page.keyboard.press('Shift+Tab');
        await expect(target).toBeFocused();
        const name = (await target.getAttribute('aria-label')) ?? (await target.textContent()) ?? `control ${i}`;
        await expect
          .poll(async () => {
            const box = await target.boundingBox();
            const bottom = await header.evaluate((h) => h.getBoundingClientRect().bottom);
            return box ? bottom - box.y : Infinity;
          }, { message: `${name.trim()} is under the header` })
          .toBeLessThanOrEqual(0);
        checked += 1;
      }
      // A page too short to put any control under the header would pass while checking nothing.
      expect(checked, 'controls placed under the header and checked').toBeGreaterThan(0);
    });
  }
}
