import { test, expect, type Page } from './fixtures';

// Mock API base. Host pinned to 127.0.0.1 (not localhost), and the port injected per run (#741, #746).
const MOCK_API = process.env.PLAYWRIGHT_MOCK_API_URL ?? 'http://127.0.0.1:3004';

test.beforeEach(async ({ request }) => {
  await request.get(`${MOCK_API}/__reset`);
});

/** Opens My Programs → Edit Custom, the list of the lifter's programs. */
async function openProgramList(page: Page) {
  await page.getByRole('tab', { name: 'My Programs' }).click();
  await page.getByRole('button', { name: 'Edit Custom' }).click();
}

async function save(page: Page) {
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByLabel('Program Name')).toHaveCount(0, { timeout: 15_000 });
}

// spec: use-case-23, requirement-238, requirement-239, requirement-242, requirement-262
test('proposed additions: move a lift out, add one, see them listed, then promote one back', async ({ page }) => {
  // Three saves and four editor loads, each a cold compile on a first local run.
  test.setTimeout(120_000);
  await page.goto('/programs');
  await page.getByRole('tab', { name: 'My Programs' }).click();
  await expect(page.getByLabel('Program Name')).toBeVisible({ timeout: 15_000 });
  await page.getByLabel('Program Name').fill('Base ABC');
  await page.getByLabel('Add lift to Day 1').selectOption({ label: 'Bench Press' });
  await page.getByLabel('Add lift to Day 1').selectOption({ label: 'Back Squat' });
  await save(page);
  // The list of programs is read with the page, so a reload shows the new one.
  await page.reload();

  // Open it, move Back Squat out of the plan, and add Face Pull to the list for Day 1.
  await openProgramList(page);
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  const section = page.getByRole('region', { name: 'Proposed additions' });
  await expect(section.getByText('None yet.')).toBeVisible({ timeout: 15_000 });
  await page.getByRole('button', { name: 'Move Back Squat #2 from Day 1 to proposed additions' }).click();
  await expect(page.getByLabel('Back Squat #2 Day 1 Week 1 sets')).toHaveCount(0);
  await expect(section.getByText(/moves here when you save the program/)).toBeVisible();

  await section.getByLabel('New proposed addition lift').selectOption({ label: 'Face Pull' });
  await section.getByLabel('New proposed addition program').selectOption({ label: 'Base ABC (this program)' });
  await section.getByLabel('New proposed addition day').selectOption({ label: 'Day 1' });
  await section.getByLabel('New proposed addition note').fill('light, high reps');
  await section.getByRole('button', { name: 'Add to proposed additions' }).click();
  // Kept at once: it's on the list before the program is saved.
  await expect(section.getByRole('list', { name: 'Proposed additions', exact: true })).toContainText('Face Pull');
  await save(page);

  // The program's read-only list names both.
  await openProgramList(page);
  const readOnly = page.getByRole('list', { name: 'Proposed additions for Base ABC' });
  await expect(readOnly.getByRole('listitem')).toHaveText(['Face Pull, Day 1 (light, high reps)', 'Back Squat, Day 1']);

  // Promote Face Pull into Day 1; after Save it's a planned row and off the list.
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.getByRole('button', { name: 'Promote Face Pull' }).click();
  await expect(page.getByLabel('Face Pull #2 Day 1 Week 3 sets')).toBeVisible();
  await save(page);
  await openProgramList(page);
  await expect(readOnly.getByRole('listitem')).toHaveText(['Back Squat, Day 1']);
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(page.getByLabel('Face Pull #2 Day 1 Week 1 sets')).toBeVisible({ timeout: 15_000 });
});
