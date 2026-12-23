import { test, expect } from './fixtures';

// Mock API base, as in timer.spec.ts (#741, #746).
const MOCK_API = process.env.PLAYWRIGHT_MOCK_API_URL ?? 'http://127.0.0.1:3004';
const DETAILS = '/macrocycle/1/workout/1/detail';

test.beforeEach(async ({ request }) => {
  await request.get(`${MOCK_API}/__reset`);
});

// #2576: at 320 px a lift row's History link ran past the row and was cut off.
// spec: quality-20
test('at 320 px every lift row shows its whole History link, and the page doesn’t scroll sideways', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto(DETAILS);
  const links = page.getByRole('link', { name: '📊 History' });
  await expect(links.first()).toBeVisible();
  const count = await links.count();
  expect(count).toBeGreaterThan(1);

  for (let i = 0; i < count; i += 1) {
    const box = await links.nth(i).evaluate((el) => {
      const link = el.getBoundingClientRect();
      const row = el.parentElement!.getBoundingClientRect();
      // The lift's own text wraps rather than running under the link (the usability test).
      const header = el.parentElement!.querySelector('button[aria-expanded]')!;
      const rights = [...header.querySelectorAll('span')]
        .map((span) => span.getBoundingClientRect())
        .filter((r) => r.width > 1)
        .map((r) => r.right);
      const textRight = Math.max(...rights);
      return { left: link.left, right: link.right, rowLeft: row.left, rowRight: row.right, textRight, spans: rights.length };
    });
    // With no text measured, the overlap check below would pass on -Infinity.
    expect(box.spans).toBeGreaterThan(0);
    expect(box.left).toBeGreaterThanOrEqual(box.rowLeft);
    expect(box.right).toBeLessThanOrEqual(box.rowRight);
    expect(box.textRight).toBeLessThanOrEqual(box.left);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});

// #2575: the hint is the ▶'s visible words; the ▶ keeps its name and a 24 by 24 target.
test('the page says what a set’s ▶ does, and each ▶ keeps its name and target size', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto(DETAILS);
  await expect(page.getByText('on a set starts the timer from that set.')).toBeVisible();
  // The words screen readers hear in place of the ▶ take no space on screen.
  const spoken = await page.getByText('Start timer button', { exact: true }).boundingBox();
  expect(spoken!.width).toBeLessThanOrEqual(1);
  expect(spoken!.height).toBeLessThanOrEqual(1);

  const lift = page.locator('button[aria-expanded]').filter({ hasText: 'Training max' }).first();
  await expect(async () => {
    if ((await lift.getAttribute('aria-expanded')) !== 'true') await lift.click();
    await expect(lift).toHaveAttribute('aria-expanded', 'true', { timeout: 1_000 });
  }).toPass();
  const play = page.getByRole('button', { name: /^Start timer at .+ Set 1$/ }).first();
  await expect(play).toBeVisible();
  const box = await play.boundingBox();
  expect(box!.width).toBeGreaterThanOrEqual(24);
  expect(box!.height).toBeGreaterThanOrEqual(24);
});
