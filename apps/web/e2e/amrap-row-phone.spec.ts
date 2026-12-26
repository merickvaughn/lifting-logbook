import { test, expect } from './fixtures';

// On a phone, an AMRAP set's weight, "lbs ×" and reps stay on one line, as on a set without the
// badge (#2930): the badge used to push the reps field onto the next line, beside Notes.

// Mock API base. Host pinned to 127.0.0.1 (not localhost): IPv4-only dev servers + Windows
// localhost -> ::1 (#741). The PORT is injected per-run by playwright.config.ts (#746).
const MOCK_API = process.env.PLAYWRIGHT_MOCK_API_URL ?? 'http://127.0.0.1:3004';

test.beforeEach(async ({ request }) => {
  await request.get(`${MOCK_API}/__reset`);
});

for (const width of [375, 320]) {
  test(`at ${width}px, an AMRAP set keeps weight × reps on one line`, async ({ page }) => {
    await page.setViewportSize({ width, height: 812 });
    await page.goto('/macrocycle/1/workout/1');

    for (const set of [1, 3]) {
      const reps = page.getByRole('spinbutton', { name: `Set ${set} reps` });
      await expect(reps).toBeVisible();
      // Both boxes come from one read in the page, so a shift between two reads can't split them,
      // and the poll waits out the page's own layout changes while it loads (#3093).
      const offsets = () =>
        page.evaluate((s) => {
          const box = (name: string) =>
            document.querySelector(`input[aria-label="Set ${s} ${name}"]`)?.getBoundingClientRect();
          const w = box('weight in lbs');
          const r = box('reps');
          if (!w || !r) throw new Error(`Set ${s}'s fields have no box`);
          return { dy: Math.abs(r.y - w.y), dx: r.x - w.x };
        }, set);
      await expect.poll(async () => (await offsets()).dy, { message: `set ${set}: reps on the weight's line` }).toBeLessThan(2);
      expect((await offsets()).dx, `set ${set}: reps after the weight`).toBeGreaterThan(0);
    }
    await expect(page.getByRole('button', { name: 'AMRAP, as many reps as possible' }).first()).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  });
}
