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
      const weight = page.getByRole('spinbutton', { name: `Set ${set} weight in lbs` });
      const reps = page.getByRole('spinbutton', { name: `Set ${set} reps` });
      await expect(reps).toBeVisible();
      const w = await weight.boundingBox();
      const r = await reps.boundingBox();
      if (w === null || r === null) throw new Error(`Set ${set}'s fields have no box`);
      expect(Math.abs(r.y - w.y), `set ${set}: reps on the weight's line`).toBeLessThan(2);
      expect(r.x, `set ${set}: reps after the weight`).toBeGreaterThan(w.x);
    }
    await expect(page.getByRole('button', { name: 'AMRAP, as many reps as possible' }).first()).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  });
}
