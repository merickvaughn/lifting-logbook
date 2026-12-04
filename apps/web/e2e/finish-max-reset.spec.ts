import { test, expect, type Request } from '@playwright/test';

// Mock API base. Host pinned to 127.0.0.1 (not localhost): IPv4-only dev servers + Windows
// localhost -> ::1 (#741). The PORT is injected per-run by playwright.config.ts so concurrent
// worktree runs don't collide (#746); the literal is a fallback for a bare `playwright test`.
const MOCK_API = process.env.PLAYWRIGHT_MOCK_API_URL ?? 'http://127.0.0.1:3004';

// Finish workout's training-max reset (#1580): a lift logged heavier than planned is offered a new
// max, and Yes holds its sets and writes it.

test.beforeEach(async ({ request }) => {
  await request.get(`${MOCK_API}/__reset`);
});

test('Yes holds the changed lift’s sets and writes the proposed max', async ({ page }) => {
  const patched: Request[] = [];
  page.on('request', (req) => {
    if (req.method() === 'PATCH') patched.push(req);
  });
  await page.goto('/macrocycle/1/workout/1');

  // Squat: set 1 at 20 lbs over its plan, the rest as planned.
  await page.getByRole('button', { name: 'Go to squat' }).click();
  const sets = page.getByRole('region', { name: 'Working sets' });
  const log = sets.getByRole('button', { name: 'Log' });
  const weight = sets.getByLabel('Weight in lbs').first();
  const planned = Number(await weight.inputValue());
  await weight.fill(String(planned + 20));
  for (let left = 3; left > 0; left--) {
    await expect(log).toHaveCount(left);
    await log.first().click();
  }
  await expect(log).toHaveCount(0);

  // Deadlift as planned: no reset for it.
  await page.getByRole('button', { name: 'Go to deadlift' }).click();
  for (let left = 3; left > 0; left--) {
    await expect(log).toHaveCount(left);
    await log.first().click();
  }

  await page.getByRole('button', { name: 'Finish workout' }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Reset training maxes?' });
  await expect(dialog.getByRole('listitem')).toHaveCount(1);
  const yes = dialog.getByRole('listitem', { name: 'squat' }).getByRole('button', { name: /^Yes, set \d+(\.\d+)? lbs$/ });
  const proposed = Number((await yes.textContent())?.match(/set ([\d.]+) lbs/)?.[1]);

  const maxWrite = page.waitForRequest((req) => req.method() === 'PATCH' && req.url().endsWith('/training-maxes'));
  await yes.click();
  expect((await maxWrite).postDataJSON()).toEqual({ maxes: [{ lift: 'squat', weight: proposed, unit: 'lbs' }] });
  await expect(page).toHaveURL(/\/macrocycle\/1$/);

  // The squat's three sets were held before the max was written.
  const holds = patched.filter((req) => req.url().includes('/lift-records/'));
  expect(holds).toHaveLength(3);
  expect(new Set(holds.map((req) => req.url())).size).toBe(3);
  for (const req of holds) expect(req.postDataJSON()).toEqual({ holdsMax: true });
  expect(patched.indexOf(holds[2])).toBeLessThan(patched.findIndex((req) => req.url().endsWith('/training-maxes')));
});

// A complex with a max of its own, logged heavier than planned, is offered a new complex max
// (#1594), and Yes writes it to the complex, not to a lift.
test('Yes holds a changed complex’s sets and writes its own max', async ({ page, request }) => {
  await request.get(`${MOCK_API}/__reset?withComplex=true`);
  // The mock's Bear, given a max of its own. The mock plans it no working sets (see
  // complex-logging.spec.ts), so any round reads as off its plan; core's tests cover a round at the
  // planned weight, which offers nothing.
  await request.patch(`${MOCK_API}/lifts/complexes/complex-bear`, { data: { trainingMax: 200 } });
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
  for (const lift of ['squat', 'deadlift']) {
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

  // Bear's two sets were held before its max was written, and no lift's max was.
  const holds = patched.filter((req) => req.url().includes('/lift-records/'));
  expect(holds).toHaveLength(2);
  for (const req of holds) expect(req.postDataJSON()).toEqual({ holdsMax: true });
  expect(patched.indexOf(holds[1])).toBeLessThan(patched.findIndex((req) => req.url().includes('/lifts/complexes/')));
  expect(patched.some((req) => req.url().endsWith('/training-maxes'))).toBe(false);
  const bear = (await (await request.get(`${MOCK_API}/lifts/complexes`)).json()) as { id: string; trainingMax: number }[];
  expect(bear.find((c) => c.id === 'complex-bear')?.trainingMax).toBe(210);
});
