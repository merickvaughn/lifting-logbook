import { test, expect } from '@playwright/test';

// The AMRAP set's badge explains itself on the workout (#2204), at desktop and phone size.

// Mock API base. Host pinned to 127.0.0.1 (not localhost): IPv4-only dev servers + Windows
// localhost -> ::1 (#741). The PORT is injected per-run by playwright.config.ts (#746).
const MOCK_API = process.env.PLAYWRIGHT_MOCK_API_URL ?? 'http://127.0.0.1:3004';

test.beforeEach(async ({ request }) => {
  await request.get(`${MOCK_API}/__reset`);
});

for (const viewport of [
  { width: 1280, height: 800 },
  { width: 375, height: 812 },
]) {
  test(`at ${viewport.width}px, tapping the AMRAP badge opens its meaning on the workout`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.goto('/macrocycle/1/workout/1');
    const badge = page.getByRole('button', { name: 'AMRAP, as many reps as possible' });
    const link = page.getByRole('link', { name: 'More in the Glossary' });
    await expect(link).toBeHidden();

    // A click before the page hydrates does nothing, so retry it.
    await expect(async () => {
      if ((await badge.getAttribute('aria-expanded')) !== 'true') await badge.click();
      await expect(link).toBeVisible({ timeout: 2_000 });
    }).toPass();
    await expect(badge).toHaveAttribute('aria-expanded', 'true');
    await expect(page.getByText('"As many reps as possible."', { exact: false })).toBeVisible();
    await expect(page).toHaveURL(/\/macrocycle\/1\/workout\/1$/);

    await badge.click();
    await expect(link).toBeHidden();
  });
}
