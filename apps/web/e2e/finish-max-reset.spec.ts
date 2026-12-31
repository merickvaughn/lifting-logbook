import { test, expect, expectMovedOn, type Page, type Request } from './fixtures';

// Mock API base. Host pinned to 127.0.0.1 (not localhost): IPv4-only dev servers + Windows
// localhost -> ::1 (#741). The PORT is injected per-run by playwright.config.ts so concurrent
// worktree runs don't collide (#746); the literal is a fallback for a bare `playwright test`.
const MOCK_API = process.env.PLAYWRIGHT_MOCK_API_URL ?? 'http://127.0.0.1:3004';

// Finish workout's training-max reset (#1580): a lift logged heavier than planned is offered a new
// max, and Yes holds its sets and writes it.

test.beforeEach(async ({ request }) => {
  await request.get(`${MOCK_API}/__reset`);
});

/** Logs workout 1 as planned, except squat's first set, at 20 lbs over its plan, then presses Finish workout. */
async function finishWithAHeavierSquat(page: Page) {
  await page.getByRole('button', { name: 'Go to Squat' }).click();
  const sets = page.getByRole('region', { name: 'Working sets' });
  const log = sets.getByRole('button', { name: 'Log' });
  const weight = sets.getByLabel('Weight in lbs').first();
  const planned = Number(await weight.inputValue());
  await weight.fill(String(planned + 20));
  for (let left = 3; left > 0; left--) {
    await expect(log).toHaveCount(left);
    await log.first().click();
  }
  // The last set's Log moves on to the next lift (#3393).
  await expectMovedOn(page, 'Squat');

  // Deadlift as planned: no reset for it.
  await page.getByRole('button', { name: 'Go to deadlift' }).click();
  for (let left = 3; left > 0; left--) {
    await expect(log).toHaveCount(left);
    await log.first().click();
  }
  await expectMovedOn(page, 'deadlift');

  await page.getByRole('button', { name: 'Finish workout' }).first().click();
}

test('Yes holds the changed lift’s sets and writes the proposed max', async ({ page }) => {
  const patched: Request[] = [];
  page.on('request', (req) => {
    if (req.method() === 'PATCH') patched.push(req);
  });
  await page.goto('/macrocycle/1/workout/1');

  await finishWithAHeavierSquat(page);
  const dialog = page.getByRole('dialog', { name: 'Reset training maxes?' });
  await expect(dialog.getByRole('listitem')).toHaveCount(1);
  const yes = dialog.getByRole('listitem', { name: 'Squat' }).getByRole('button', { name: /^Yes, set \d+(\.\d+)? lbs$/ });
  const proposed = Number((await yes.textContent())?.match(/set ([\d.]+) lbs/)?.[1]);

  const maxWrite = page.waitForRequest((req) => req.method() === 'PATCH' && req.url().endsWith('/training-maxes'));
  await yes.click();
  expect((await maxWrite).postDataJSON()).toEqual({ maxes: [{ lift: 'Squat', weight: proposed, unit: 'lbs' }] });
  await expect(page).toHaveURL(/\/macrocycle\/1$/);

  // The squat's three sets were held before the max was written.
  const holds = patched.filter((req) => req.url().includes('/lift-records/'));
  expect(holds).toHaveLength(3);
  expect(new Set(holds.map((req) => req.url())).size).toBe(3);
  for (const req of holds) expect(req.postDataJSON()).toEqual({ holdsMax: true });
  expect(patched.indexOf(holds[2])).toBeLessThan(patched.findIndex((req) => req.url().endsWith('/training-maxes')));
});

// A deload or test week's weights say nothing about the max, so Finish offers no reset (#2238). The
// same program with no week type is the control: there the same sets are offered one.
for (const weekType of [undefined, 'deload', 'test'] as const) {
  const offer = weekType ? 'no new max' : 'a new max';
  test(`a ${weekType ?? 'training'} week’s heavier set is offered ${offer}`, async ({ page, request }) => {
    const row = { week: 1, offset: 0, increment: 5, sets: 3, reps: 5, amrap: true, warmUpPct: '', wtDecrementPct: 0, activation: '' };
    const created = await request.post(`${MOCK_API}/v1/programs/custom`, {
      data: {
        name: 'One Week',
        specs: ['Squat', 'deadlift'].map((lift, i) => ({ ...row, lift, order: i + 1, ...(weekType && { weekType }) })),
      },
    });
    const { id } = (await created.json()) as { id: string };
    expect((await request.post(`${MOCK_API}/v1/programs/${id}/switch`)).status()).toBe(200);
    const maxWrites: string[] = [];
    page.on('request', (req) => {
      if (req.method() === 'PATCH' && req.url().endsWith('/training-maxes')) maxWrites.push(req.url());
    });

    await page.goto('/macrocycle/1/workout/1');
    await finishWithAHeavierSquat(page);

    const dialog = page.getByRole('dialog', { name: 'Reset training maxes?' });
    if (weekType) {
      // Finish goes straight to the dashboard; with a reset to offer, it waits for the answer.
      await expect(page).toHaveURL(/\/macrocycle\/1(\?.*)?$/);
      await expect(dialog).toHaveCount(0);
      expect(maxWrites).toEqual([]);
    } else {
      await expect(dialog.getByRole('listitem', { name: 'Squat' })).toBeVisible();
    }
  });
}

// A complex with a max of its own, logged heavier than planned, is offered a new complex max
// (#1594), and Yes writes it to the complex, not to a lift.
test('Yes holds a set of a changed complex and writes its own max', async ({ page, request }) => {
  await request.get(`${MOCK_API}/__reset?withComplex=true`);
  // The mock's Bear, given a max of its own. The mock plans it no working sets (see
  // complex-logging.spec.ts), so any round reads as off its plan; core's tests cover a round at the
  // planned weight, which offers nothing.
  await request.patch(`${MOCK_API}/v1/lifts/complexes/complex-bear`, { data: { trainingMax: 200 } });
  const patched: Request[] = [];
  page.on('request', (req) => {
    if (req.method() === 'PATCH') patched.push(req);
  });
  await page.goto('/macrocycle/1/workout/1');

  // One round of Bear at 210, over its max.
  const card = page.getByRole('region', { name: 'Bear' });
  await card.getByLabel('Weight (lbs) for Bear').fill('210');
  await card.getByRole('button', { name: 'Add a round of Bear' }).click();
  await card.getByRole('button', { name: 'Save Bear rounds' }).click();
  await expect(card.getByRole('list', { name: 'Bear logged rounds' }).getByText(/^Round 1: .* at 210 lbs$/)).toBeVisible();

  // Squat and deadlift as planned: no reset for either.
  const sets = page.getByRole('region', { name: 'Working sets' });
  const log = sets.getByRole('button', { name: 'Log' });
  for (const lift of ['Squat', 'deadlift']) {
    await page.getByRole('button', { name: `Go to ${lift}` }).click();
    for (let left = 3; left > 0; left--) {
      await expect(log).toHaveCount(left);
      await log.first().click();
    }
  }

  await page.getByRole('button', { name: 'Finish workout' }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Reset training maxes?' });
  await expect(dialog.getByRole('listitem')).toHaveCount(1);
  const row = dialog.getByRole('listitem', { name: 'Bear' });
  await expect(row).toContainText('200 lbs → 210 lbs');

  const maxWrite = page.waitForRequest((req) => req.method() === 'PATCH' && req.url().endsWith('/lifts/complexes/complex-bear'));
  await row.getByRole('button', { name: 'Yes, set 210 lbs' }).click();
  expect((await maxWrite).postDataJSON()).toEqual({ trainingMax: 210 });
  await expect(page).toHaveURL(/\/macrocycle\/1$/);

  // One of Bear's sets was held before its max was written, and no lift's max was.
  const holds = patched.filter((req) => req.url().includes('/lift-records/'));
  expect(holds).toHaveLength(1);
  expect(holds[0].postDataJSON()).toEqual({ holdsMax: true });
  expect(patched.indexOf(holds[0])).toBeLessThan(patched.findIndex((req) => req.url().includes('/lifts/complexes/')));
  expect(patched.some((req) => req.url().endsWith('/training-maxes'))).toBe(false);
  const bear = (await (await request.get(`${MOCK_API}/v1/lifts/complexes`)).json()) as { id: string; trainingMax: number }[];
  expect(bear.find((c) => c.id === 'complex-bear')?.trainingMax).toBe(210);
});
