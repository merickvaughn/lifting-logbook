import { test, expect, type Page } from '@playwright/test';

// The workout workflow from start to finish in the browser, and what each page hands the next
// (#2119). The narrow specs each check one page; this one checks that a weigh-in, a workout's sets
// and its groups reach the pages that read them. Under /__reset?withJourney=true the mock API only
// stores and lists what it is sent, and plans chin-ups in every workout, so every value checked here
// is one the web computed or sent. What the server computes from the sets, such as progression and
// the weekly counts, is checked by the API's journey (apps/api/src/testing/workout-journey-contract.ts).

// Mock API base. Host pinned to 127.0.0.1 (not localhost): IPv4-only dev servers + Windows
// localhost -> ::1 (#741). The PORT is injected per-run by playwright.config.ts (#746).
const MOCK_API = process.env.PLAYWRIGHT_MOCK_API_URL ?? 'http://127.0.0.1:3004';

// The mock macrocycle's workouts are on 2025-01-06, -08 and -10.
const WORKOUT_1_DAY = '2025-01-06';
const WORKOUT_2_DAY = '2025-01-08';

const main = (page: Page) => page.getByRole('main');
const workingSets = (page: Page) => page.getByRole('region', { name: 'Working sets' });

test.beforeEach(async ({ request }) => {
  await request.get(`${MOCK_API}/__reset?withJourney=true`);
  // A custom lift: the web makes one only in an import, which import.spec.ts covers.
  await request.post(`${MOCK_API}/v1/lifts/custom`, { data: { name: 'Sled Drag', classification: 'accessory' } });
});

/** Logs every planned set left of `lift`, as planned unless `weight` says otherwise for one. */
async function logPlannedSets(page: Page, lift: string, weight?: (setNum: number) => string | undefined) {
  await page.getByRole('button', { name: `Go to ${lift}` }).click();
  const log = workingSets(page).getByRole('button', { name: 'Log' });
  const left = await log.count();
  const sent = [];
  for (let setNum = 1; setNum <= left; setNum++) {
    await expect(log).toHaveCount(left - setNum + 1);
    const typed = weight?.(setNum);
    if (typed !== undefined) await workingSets(page).getByLabel('Weight in lbs').first().fill(typed);
    const posted = page.waitForRequest((req) => req.method() === 'POST' && req.url().endsWith('/lift-records'));
    await log.first().click();
    sent.push((await posted).postDataJSON() as { lift: string; weight: number; loggedBodyWeight?: number });
  }
  await expect(log).toHaveCount(0);
  return sent;
}

test('a workout from a weigh-in to History, and what a later weigh-in changes', async ({ page, request }) => {
  test.setTimeout(300_000);

  await test.step('saves a superset to use in the workout', async () => {
    await page.goto('/settings/groups');
    const editor = page.locator('section', { has: page.getByRole('heading', { level: 2, name: 'Supersets and circuits' }) });
    await editor.getByRole('button', { name: 'New group' }).click();
    await editor.getByLabel('Group name').fill('Press and row');
    await editor.getByRole('combobox', { name: 'Group lift 1', exact: true }).selectOption({ label: 'Bench Press' });
    await editor.getByRole('combobox', { name: 'Group lift 2', exact: true }).selectOption({ label: 'Barbell Row' });
    await editor.getByRole('button', { name: 'Save group' }).click();
    await expect(editor.getByText('Superset: Bench Press, Barbell Row')).toBeVisible();
  });

  await test.step('sets a chin-up goal relative to body weight, with no weigh-in yet', async () => {
    await page.goto('/settings/strength-goals');
    await expect(page.getByText('No weight recorded')).toBeVisible();
    await page.getByLabel('Body weight ratio for Chin-up').fill('1.5');
    await expect(page.getByTitle(/^1\.5× BW = /)).toHaveCount(0);
  });

  let chinUps: { weight: number; loggedBodyWeight?: number }[] = [];
  await test.step('workout 1 asks for the day’s body weight, and logs chin-ups as added load on it', async () => {
    await page.goto('/macrocycle/1/workout/1');
    const recorded = page.waitForRequest((req) => req.method() === 'PUT' && req.url().endsWith(`/body-weight/${WORKOUT_1_DAY}`));
    await page.getByLabel('Body weight (lbs)').fill('180');
    await page.getByRole('button', { name: 'Continue' }).click();
    expect((await recorded).postDataJSON()).toEqual({ weight: 180, unit: 'lbs' });

    await logPlannedSets(page, 'squat');
    await logPlannedSets(page, 'deadlift');
    // Planned at the 220 lb max: 40 added on 180. The top set 10 lbs over, so Finish offers to
    // raise the max (#1580).
    await page.getByRole('button', { name: 'Go to chin-up' }).click();
    await expect(workingSets(page).getByLabel('Weight in lbs').first()).toHaveValue('40');
    chinUps = await logPlannedSets(page, 'chin-up', (setNum) => (setNum === 3 ? '50' : undefined));
    expect(chinUps.map((s) => [s.weight, s.loggedBodyWeight])).toEqual([[40, 180], [40, 180], [50, 180]]);
  });

  await test.step('Finish workout reports the chin-up max reset in body weight and added load', async () => {
    await page.getByRole('button', { name: 'Finish workout' }).first().click();
    const reset = page.getByRole('dialog', { name: 'Reset training maxes?' });
    await expect(reset.getByRole('listitem', { name: 'Chin-up' })).toContainText(
      'You hit the target reps at 230 lbs total, with 180 lbs body weight and 50 lbs added.',
    );
    await reset.getByRole('button', { name: 'Not now' }).click();
    await expect(page).toHaveURL(/\/macrocycle\/1$/);
  });

  await test.step('+ Workout logs a catalog lift, a custom lift, a saved superset and a complex', async () => {
    await page.getByRole('navigation', { name: 'Primary' }).getByRole('link', { name: '+ Workout' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'New non-cycle workout' })).toBeVisible();
    // The date fills in once the page has hydrated; a set saved before then has none.
    await expect(main(page).getByLabel('Date')).not.toHaveValue('');

    for (const [lift, weight, reps] of [['Bench Press', '210', '5'], ['Sled Drag', '90', '10']] as const) {
      await main(page).getByLabel('Lift').fill(lift);
      await main(page).getByLabel('Weight (lbs)').fill(weight);
      await main(page).getByLabel('Reps').fill(reps);
      await main(page).getByRole('button', { name: 'Save set' }).click();
      await expect(main(page).getByText(`${lift} set 1: ${weight} lbs × ${reps}`)).toBeVisible();
    }
    await expect(page).toHaveURL(/\/non-cycle\/1$/);

    await main(page).getByRole('button', { name: '+ Group' }).click();
    await main(page).getByRole('list', { name: 'Saved supersets and circuits' }).getByRole('button', { name: 'Press and row' }).click();
    // The saved superset fills in New group: its bench press, already logged today, and its row.
    const form = main(page).getByRole('region', { name: 'New group' });
    await expect(form.getByRole('checkbox', { name: 'Bench Press' })).toBeChecked();
    await expect(form.getByRole('button', { name: 'Don’t add Barbell Row' })).toBeVisible();
    await form.getByRole('button', { name: 'Group', exact: true }).click();
    // The bench press set already logged is round 1 of the superset; the row joins it.
    const round1 = main(page).getByRole('region', { name: 'Superset A round 1' });
    await expect(round1.getByRole('listitem').first()).toContainText(/Bench Press, set 1.*Logged:\s*210 lbs × 5/);
    await round1.getByLabel('Barbell Row set 1 weight in lbs').fill('135');
    await round1.getByLabel('Barbell Row set 1 reps').fill('8');
    const rowSet = page.waitForRequest((req) => req.method() === 'POST' && req.url().includes('lift-records'));
    await round1.getByRole('button', { name: 'Log Barbell Row, set 1' }).click();
    expect((await rowSet).postDataJSON()).toMatchObject({ weight: 135, reps: 8, setGroup: 'A' });

    await main(page).getByRole('button', { name: '+ Group' }).click();
    await main(page).getByRole('list', { name: 'Saved complexes' }).getByRole('button', { name: 'Bear' }).click();
    const bear = main(page).getByRole('region', { name: 'Bear' });
    await bear.getByLabel('Weight (lbs) for Bear').fill('135');
    await bear.getByRole('button', { name: 'Add a round of Bear' }).click();
    await bear.getByRole('button', { name: 'Save Bear rounds' }).click();
    await expect(bear.getByText(/Round 1: deadlift × 1, squat × 2 at 135 lbs/)).toBeVisible();
  });

  await test.step('edits one set, deletes another, and finishes', async () => {
    await main(page).getByRole('button', { name: 'Edit Sled Drag set 1' }).click();
    await main(page).getByRole('listitem').getByLabel('Reps').fill('12');
    await main(page).getByRole('listitem').getByRole('button', { name: 'Save' }).click();
    await expect(main(page).getByText('Sled Drag set 1: 90 lbs × 12')).toBeVisible();

    const removed = page.waitForRequest((req) => req.method() === 'DELETE' && req.url().includes('/lift-records/'));
    await main(page).getByRole('button', { name: 'Remove Bear round 1' }).click();
    await main(page).getByRole('button', { name: 'Confirm remove Bear round 1' }).click();
    await removed;
    await expect(main(page).getByText(/Round 1: deadlift × 1/)).toHaveCount(0);

    const records = (await (await request.get(`${MOCK_API}/v1/non-cycle-workouts`)).json()) as { lift: string; reps: number }[];
    expect(records.map((r) => `${r.lift} × ${r.reps}`).sort()).toEqual(['Barbell Row × 8', 'Bench Press × 5', 'Sled Drag × 12']);

    // The bench press went past its 200 lb max, so Finish offers to raise it (#1719).
    await main(page).getByRole('button', { name: 'Finish workout' }).click();
    const reset = page.getByRole('dialog', { name: 'Reset training maxes?' });
    await expect(reset.getByRole('listitem', { name: 'Bench Press' })).toContainText('200 lbs → 215 lbs');
    await reset.getByRole('button', { name: 'Not now' }).click();
    await expect(page).toHaveURL(/\/history$/);
  });

  await test.step('History lists the sets of both workouts as they were left', async () => {
    // One row per set left standing: the edit shows, the removed complex round doesn't.
    const nonCycle = page.getByRole('row').filter({ has: page.getByRole('link', { name: 'Non-cycle workout 1' }) });
    await expect(nonCycle).toHaveCount(3);
    await expect(nonCycle.filter({ hasText: 'Sled Drag' })).toContainText('90 lbs × 12');
    await expect(nonCycle.filter({ hasText: 'Barbell Row' })).toContainText('Superset, round 1');
    const chinUps = page.getByRole('row', { name: /^2025-01-06 Chin-up / });
    await expect(chinUps).toHaveCount(3);
    await expect(chinUps.filter({ hasText: '50 lbs × 5' })).toHaveCount(1);
    // Not the calendar: the server reads weigh-ins from its own day's window, which a pinned
    // browser clock can't move back to the mock's 2025 workouts.
  });

  await test.step('a heavier weigh-in two days later moves the goal and the next workout, not the logged sets', async () => {
    await page.goto('/history');
    await page.getByRole('tab', { name: 'Measurements' }).click();
    await page.getByLabel('Date', { exact: true }).fill(WORKOUT_2_DAY);
    await page.getByLabel('Weight (lbs)', { exact: true }).fill('200');
    await page.getByRole('button', { name: 'Add weigh-in' }).click();
    const list = page.getByRole('table', { name: 'Weigh-ins, newest first' });
    await expect(list.getByRole('row', { name: new RegExp(`${WORKOUT_2_DAY} 200 lbs`) })).toBeVisible();
    await expect(list.getByRole('row', { name: new RegExp(`${WORKOUT_1_DAY} 180 lbs`) })).toBeVisible();

    // The goal's target follows the latest weigh-in: 1.5 × 200.
    await page.goto('/settings/strength-goals');
    await expect(page.getByRole('button', { name: 'Record new body weight' })).toContainText('200 lbs');
    await page.getByLabel('Body weight ratio for Chin-up').fill('1.5');
    await expect(page.getByTitle('1.5× BW = 300 lbs at current weight')).toBeVisible();

    // Workout 2 is on the new weigh-in's day: no gate, and its chin-ups plan 20 added on 200.
    await page.goto('/macrocycle/1/workout/2');
    await expect(page.getByLabel('Body weight (lbs)')).toHaveCount(0);
    await page.getByRole('button', { name: 'Go to chin-up' }).click();
    await expect(workingSets(page).getByLabel('Weight in lbs').first()).toHaveValue('20');

    // Workout 1's chin-ups keep the added load they were logged with, on 180.
    await page.goto('/macrocycle/1/workout/1');
    await page.getByRole('button', { name: 'Go to Chin-up' }).click();
    await expect(workingSets(page).getByText('+50 lbs × 5')).toBeVisible();
    await expect(workingSets(page).getByText('+40 lbs × 5')).toHaveCount(2);
  });
});
