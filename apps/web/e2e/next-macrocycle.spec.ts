import { expect, test } from './fixtures';

const MOCK_API = process.env.PLAYWRIGHT_MOCK_API_URL ?? 'http://127.0.0.1:3004';

// #1862, #2317: the dashboard's card ends the current macrocycle and starts the next one on the
// same program in one click from its Review.
test('starts the next macrocycle on the same program in one click and shows the recalculated maxes', async ({
  page,
  request,
}) => {
  await request.get(`${MOCK_API}/__reset`);
  await page.goto('/macrocycle/1');

  await page.getByRole('button', { name: 'Start next macrocycle…' }).click();
  await expect(page.getByText(/Squat: 310 lbs/)).toBeVisible();
  await page.getByRole('button', { name: 'End Macrocycle 1 and start the next' }).click();

  await expect(page.getByRole('heading', { name: 'Macrocycle 2 has started' })).toBeVisible();
  const squat = page.getByRole('row', { name: /squat/i }).first();
  await expect(squat.getByRole('cell')).toHaveText(['300 lbs', '310 lbs']);

  await page.getByRole('link', { name: 'Go to Macrocycle 2' }).click();
  await expect(page.getByRole('heading', { name: 'Macrocycle 2', exact: true })).toBeVisible();
});

// #2317: switch program, change one max, confirm, and land on the new program's macrocycle.
test('switches program, starts from an edited max, and opens the new macrocycle', async ({ page, request }) => {
  await request.get(`${MOCK_API}/__reset`);
  await page.goto('/macrocycle/1');
  await page.getByRole('button', { name: 'Start next macrocycle…' }).click();

  await page.getByRole('button', { name: 'Change program' }).click();
  await page.getByRole('radio', { name: /^Reverse Pyramid Training/ }).check();
  await expect(page.getByRole('heading', { name: /^About Reverse Pyramid Training/ })).toBeVisible();
  await page.getByRole('button', { name: 'Back to review' }).click();

  await page.getByRole('button', { name: 'Change training maxes' }).click();
  const bench = page.getByLabel('Bench Press');
  await bench.fill('225');
  await page.getByRole('button', { name: 'Back to review' }).click();
  await expect(page.getByText(/Bench Press: 225 lbs/)).toBeVisible();

  await page.getByRole('button', { name: /^Start Reverse Pyramid Training/ }).click();
  await expect(page.getByRole('heading', { name: /^Switch to Reverse Pyramid Training/ })).toBeVisible();
  await page.getByRole('button', { name: /^Switch and start Reverse Pyramid Training/ }).click();

  await expect(page.getByRole('heading', { name: /Macrocycle 1 has started$/ })).toBeVisible();
  // Before is the started program's own max, and RPT had none; Now is the one the lifter typed.
  const benchRow = page.getByRole('row', { name: /bench press/i }).first();
  await expect(benchRow.getByRole('cell')).toHaveText(['—', '225 lbs']);

  await page.getByRole('link', { name: 'Go to Macrocycle 1' }).click();
  await expect(page.getByRole('heading', { name: 'Macrocycle 1', exact: true })).toBeVisible();
});

// #2318: the three things that save in their own step, then a start. Each is checked on Review and
// again on the settings page that owns it.
test('begins a phase, adds a focus block and sets a goal from the form, then starts', async ({ page, request }) => {
  await request.get(`${MOCK_API}/__reset`);
  await page.goto('/macrocycle/1');
  await page.getByRole('button', { name: 'Start next macrocycle…' }).click();
  const rowOf = (label: string) =>
    page.locator('dl > div').filter({ has: page.getByRole('term').filter({ hasText: label }) });
  await expect(rowOf('Training phase')).toContainText('None set');
  await expect(rowOf('Focus blocks')).toContainText('None during this macrocycle');
  await expect(rowOf('Strength goals')).toContainText('No goals set');

  await page.getByRole('button', { name: 'Change training phase' }).click();
  await page.getByLabel(/^Begin a training phase on/).selectOption('Strength');
  await page.getByRole('button', { name: 'Begin phase' }).click();
  await expect(page.getByText(/^Saved\. Strength begins/)).toBeVisible();
  await page.getByRole('button', { name: 'Back to review' }).click();
  await expect(rowOf('Training phase')).toContainText('Strength, since');

  await page.getByRole('button', { name: 'Change focus blocks' }).click();
  await page.getByRole('button', { name: 'Add a focus block' }).click();
  const form = page.getByRole('region', { name: /^New .* focus block$/ });
  await form.getByRole('combobox', { name: 'Area' }).selectOption('Calves');
  await form.getByRole('button', { name: 'Save focus block' }).click();
  await expect(page.getByText(/^Saved the Calves focus block/)).toBeVisible();
  await page.getByRole('button', { name: 'Back to review' }).click();
  await expect(rowOf('Focus blocks')).toContainText('Calves');

  await page.getByRole('button', { name: 'Change strength goals' }).click();
  await page.getByRole('button', { name: 'Absolute (lbs/kg)' }).first().click();
  await page.getByLabel('Target weight for Squat').fill('405');
  await page.getByRole('button', { name: 'Save' }).first().click();
  await expect(page.getByRole('button', { name: 'Remove' })).toBeVisible();
  await page.getByRole('button', { name: 'Back to review' }).click();
  await expect(rowOf('Strength goals')).toContainText('Squat: 405 lbs');

  await page.getByRole('button', { name: 'End Macrocycle 1 and start the next' }).click();
  await expect(page.getByRole('heading', { name: 'Macrocycle 2 has started' })).toBeVisible();

  await page.goto('/settings/phases');
  await expect(page.getByText(/Strength/).first()).toBeVisible();
  await page.goto('/programs/focus');
  await expect(page.getByText(/Calves/).first()).toBeVisible();
  await page.goto('/settings/strength-goals');
  await expect(page.getByLabel('Target weight for Squat')).toHaveValue('405');
});
