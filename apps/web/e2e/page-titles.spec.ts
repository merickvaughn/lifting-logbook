import path from 'node:path';
import { test, expect } from './fixtures';
import { listWarmupRoutes } from './warmup-routes';

// Mock API base; see settings-buttons.spec.ts for why it is 127.0.0.1 (#741, #746).
const MOCK_API = process.env.PLAYWRIGHT_MOCK_API_URL ?? 'http://127.0.0.1:3004';

const W = '/macrocycle/1/workout/1';

// The titles #2523 added, at the mock's records. A lift is named as its page's heading names it:
// the mock stores `Squat`, the shipped 5-3-1 preset's spelling, and it shows as stored. Every other
// page is held to the pattern below. `/macrocycle` redirects at the mock's records, so its own
// title isn't read here.
const EXPECTED: Record<string, string> = {
  '/': 'Lifting Logbook — Track your lifts',
  '/history': 'Lift History — Lifting Logbook',
  '/programs': 'Programs — Lifting Logbook',
  '/programs/focus': 'Focus work — Lifting Logbook',
  '/macrocycle/1': 'Macrocycle 1 — Lifting Logbook',
  '/macrocycle/1/plan': 'Macrocycle Plan — Macrocycle 1 — Lifting Logbook',
  '/macrocycle/1/program': 'Program — Macrocycle 1 — Lifting Logbook',
  [W]: 'Log Workout 1 — Lifting Logbook',
  [`${W}/detail`]: 'Workout 1 — Lifting Logbook',
  [`${W}/detail/Squat`]: 'Squat — Workout 1 — Lifting Logbook',
  [`${W}/detail/manage-lifts`]: 'Manage Lifts — Workout 1 — Lifting Logbook',
  [`${W}/detail/manage-lifts/pick`]: 'Add Lift — Workout 1 — Lifting Logbook',
  [`${W}/detail/manage-lifts/edit/Squat`]: 'Edit Lift: Squat — Workout 1 — Lifting Logbook',
  '/non-cycle/new': 'New non-cycle workout — Lifting Logbook',
  '/non-cycle/1': 'Non-cycle workout 1 — Lifting Logbook',
  // Lands on `/` with no `to` (see REDIRECTS).
  '/sign-in/from-app': 'Lifting Logbook — Track your lifts',
};

// Pages that only redirect, so the title read is the page they land on.
// The timer page opens the logger since #3067. `/sign-in/from-app` redirects only under the
// suite's dev auth, which needs no sign-in token (#2997); with Clerk it shows "Signing in", which
// its page.test.tsx checks.
const REDIRECTS = new Set(['/macrocycle', '/settings/complexes', `${W}/timer`, '/sign-in/from-app']);

test.beforeEach(async ({ request }) => {
  await request.get(`${MOCK_API}/__reset?withNonCycleWorkout=true`);
});

test.describe('every page has a title of its own (#2523)', () => {
  for (const route of listWarmupRoutes(path.join(__dirname, '..', 'app'))) {
    // spec: quality-18
    test(route, async ({ page }) => {
      const response = await page.goto(route);
      expect(response?.status(), 'the page loads').toBeLessThan(400);
      if (REDIRECTS.has(route)) expect(new URL(page.url()).pathname).not.toBe(route);
      const expected = EXPECTED[route];
      if (expected !== undefined) await expect(page).toHaveTitle(expected);
      else await expect(page).toHaveTitle(/^\S.* — Lifting Logbook$/);
    });
  }

  test('a workout number its page answers "not found" for keeps the not-found title', async ({ page }) => {
    await page.goto('/macrocycle/1/workout/abc/detail');
    await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible();
    await expect(page).toHaveTitle('Page not found — Lifting Logbook');
  });

  test('a lift picker replacing a lift names the lift it replaces', async ({ page }) => {
    await page.goto(`${W}/detail/manage-lifts/pick?action=replace&replacing=Squat`);
    await expect(page).toHaveTitle('Replace Squat — Workout 1 — Lifting Logbook');
  });
});
