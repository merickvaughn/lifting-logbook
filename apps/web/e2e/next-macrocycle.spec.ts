import { expect, test } from './fixtures';

const MOCK_API = process.env.PLAYWRIGHT_MOCK_API_URL ?? 'http://127.0.0.1:3004';

// #1862, #2317: the dashboard's card ends the current macrocycle and starts the next one on the
// same program in one click from its Review.
// spec: use-case-9
test('starts the next macrocycle on the same program in one click and shows the recalculated maxes', async ({
  page,
  request,
}) => {
  await request.get(`${MOCK_API}/__reset`);
  await page.goto('/macrocycle/1');

  await page.getByRole('button', { name: 'Start next macrocycle…' }).click();
  // Before confirming, the lifter sees what each max would become and what it is now (#1963).
  await expect(page.getByText(/Squat: 310 lbs\s*\(now 300 lbs;/)).toBeVisible();
  await page.getByRole('button', { name: 'End Macrocycle 1 and start the next' }).click();

  await expect(page.getByRole('heading', { name: 'Macrocycle 2 has started' })).toBeVisible();
  const squat = page.getByRole('row', { name: /squat/i }).first();
  await expect(squat.getByRole('cell')).toHaveText(['300 lbs', '310 lbs']);

  await page.getByRole('link', { name: 'Go to Macrocycle 2' }).click();
  await expect(page.getByRole('heading', { name: 'Macrocycle 2', exact: true })).toBeVisible();
});

// #2807: a past start date on or before workouts logged in the ending macrocycle is allowed, with
// a notice saying how many stay behind and how to move them.
// spec: rule-323
test('warns when a past start date is on or before logged workouts, and still starts', async ({ page, request }) => {
  // withGroups makes the mock keep the sets logged below, so the dashboard counts them as logged.
  await request.get(`${MOCK_API}/__reset?withGroups=true`);
  for (const [workoutNum, date] of [
    [1, '2025-01-06'],
    [2, '2025-01-08'],
  ] as const) {
    const res = await request.post(`${MOCK_API}/v1/programs/5-3-1/lift-records`, {
      data: { program: '5-3-1', macrocycleNum: 1, workoutNum, date, lift: 'Squat', setNum: 1, weight: 200, reps: 5 },
    });
    expect(res.status()).toBe(201);
  }
  await page.goto('/macrocycle/1');
  await page.getByRole('button', { name: 'Start next macrocycle…' }).click();
  await page.getByRole('button', { name: 'Change start date and training days' }).click();

  // The step's region is labelled "Start date and training days" too, so the field by its role.
  const date = page.getByRole('textbox', { name: 'Start date' });
  await date.fill('2025-01-06');
  const two = /^2 workouts of Macrocycle 1 are on or after this date\. They stay in Macrocycle 1 unless you move them: after you start, open a workout with nothing logged and choose “Use a workout you already logged”\.$/;
  await expect(date).toHaveAccessibleDescription(/2 workouts of Macrocycle 1 are on or after this date/);
  await expect(page.getByText(two)).toBeVisible();
  await date.fill('2025-01-08');
  await expect(page.getByText(/^1 workout of Macrocycle 1 is on or after this date\./)).toBeVisible();
  await date.fill('2025-01-09');
  await expect(page.getByText(/on or after this date/)).toHaveCount(0);

  await date.fill('2025-01-06');
  await page.getByRole('button', { name: 'Back to review' }).click();
  const datesRow = page.locator('dl > div').filter({ has: page.getByRole('term').filter({ hasText: 'Start date and training days' }) });
  await expect(datesRow).toContainText('2 workouts of Macrocycle 1 are on or after this date.');

  await page.getByRole('button', { name: 'End Macrocycle 1 and start the next' }).click();
  await expect(page.getByRole('heading', { name: 'Macrocycle 2 has started' })).toBeVisible();
});

// #2675: the lifter runs 5/3/1 for two mesocycles this time, and the new macrocycle's dashboard
// lists six weeks, not twelve.
test('starts a macrocycle of a chosen length, which its dashboard follows', async ({ page, request }) => {
  await request.get(`${MOCK_API}/__reset`);
  await page.goto('/macrocycle/1');

  await page.getByRole('button', { name: 'Start next macrocycle…' }).click();
  const lengthRow = page.locator('dl > div').filter({ has: page.getByRole('term').filter({ hasText: 'Length' }) });
  await expect(lengthRow).toContainText('4 mesocycles (12 weeks)');
  await page.getByRole('button', { name: 'Change length' }).click();
  await page.getByLabel('Mesocycles').fill('2');
  await expect(page.getByText(/^6 weeks, last workout/)).toBeVisible();
  await page.getByRole('button', { name: 'Back to review' }).click();
  await expect(lengthRow).toContainText('2 mesocycles (6 weeks)');
  await page.getByRole('button', { name: 'End Macrocycle 1 and start the next' }).click();

  await expect(page.getByRole('heading', { name: 'Macrocycle 2 has started' })).toBeVisible();
  await page.getByRole('link', { name: 'Go to Macrocycle 2' }).click();
  await expect(page.getByRole('heading', { name: 'Week 6' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Week 7' })).toHaveCount(0);
});

// #2317: switch program, change one max, confirm, and land on the new program's macrocycle.
// spec: use-case-19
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
  await form.getByRole('combobox', { name: 'Area or quality' }).selectOption('Calves');
  // #2672: a quarter to begin with, or the program's duration, to the macrocycle's last workout.
  const length = form.getByRole('group', { name: 'Length' });
  await expect(length.getByRole('radio', { name: /^A quarter, to / })).toBeChecked();
  const programLength = length.getByRole('radio', { name: /^For the program’s duration, to / });
  // "… to Fri, Jan 1": the block's list entry ends on the same day, as "– Jan 1".
  const label = (await length.locator('label').filter({ hasText: /^For the program’s duration, to / }).textContent()) ?? '';
  const lastWorkout = label.replace(/^.*, /, '');
  expect(lastWorkout).toMatch(/^[A-Z][a-z]{2} \d{1,2}$/);
  await programLength.check();
  await form.getByRole('button', { name: 'Save focus block' }).click();
  await expect(page.getByText(/^Saved the Calves focus block/)).toBeVisible();
  await page.getByRole('button', { name: 'Back to review' }).click();
  await expect(rowOf('Focus blocks')).toContainText(new RegExp(`Calves, .* – ${lastWorkout} `));

  await page.getByRole('button', { name: 'Change strength goals' }).click();
  await page.getByRole('button', { name: 'Absolute (lbs/kg)' }).first().click();
  await page.getByLabel('Target weight for Squat').fill('405');
  await page.getByRole('button', { name: 'Save goal for Squat' }).click();
  await expect(page.getByText('Goal saved.')).toBeVisible();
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

// #2318: a phase already planned over the start date is fixed on Settings, in a new tab, and the
// form still holds the start date on return.
test('keeps the form while a phase in the way is changed on Settings', async ({ page, request }) => {
  await request.get(`${MOCK_API}/__reset`);
  // Far enough ahead that neither date is in the past, whenever this runs.
  const year = new Date().getFullYear() + 1;
  await request.post(`${MOCK_API}/v1/phases`, {
    data: { setting: 'training', phase: 'peaking', startDate: `${year}-06-01`, endDate: `${year}-06-20` },
  });
  await page.goto('/macrocycle/1');
  await page.getByRole('button', { name: 'Start next macrocycle…' }).click();
  await page.getByRole('button', { name: 'Change start date and training days' }).click();
  await page.getByRole('textbox', { name: 'Start date' }).fill(`${year}-06-15`);
  await page.getByRole('button', { name: 'Back to review' }).click();
  await page.getByRole('button', { name: 'Change training phase' }).click();
  await expect(page.getByText(/^To begin another phase on .* first change the dates of Peaking/)).toBeVisible();
  await page.getByLabel(/^Begin a training phase on/).selectOption('Strength');

  const opened = page.waitForEvent('popup');
  await page.getByRole('link', { name: 'Settings → Phases' }).click();
  const settings = await opened;
  // The popup is a new page, server-rendered: an Edit click before it hydrates does nothing, and
  // on a loaded machine its scripts can arrive seconds after the button shows (#2641). So click
  // until the form opens.
  const endDate = settings.getByLabel('End date');
  await expect(async () => {
    if (!(await endDate.isVisible())) await settings.getByRole('button', { name: /^Edit Peaking/ }).click({ timeout: 1_000 });
    await expect(endDate).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 20_000 });
  await endDate.fill(`${year}-06-14`);
  await settings.getByRole('button', { name: 'Save training phase' }).click();
  await expect(settings.getByText(/^Saved Peaking/)).toBeVisible();
  await settings.close();
  // Headless Chromium doesn't report the return to this tab.
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));

  await expect(page.getByText(/^To begin another phase on/)).toBeHidden();
  await page.getByRole('button', { name: 'Begin phase' }).click();
  await expect(page.getByText(/^Saved\. Strength begins/)).toBeVisible();
});
