import { readFileSync } from 'node:fs';
import { test, expect, type Page, type Locator } from './fixtures';

const MOCK_API = process.env.PLAYWRIGHT_MOCK_API_URL ?? 'http://127.0.0.1:3004';

test.beforeEach(async ({ request }) => {
  await request.get(`${MOCK_API}/__reset`);
});

/**
 * Turns on Edit stack mode and waits until the page shows it. In a full local run the Edit stack
 * click once completed but the page never entered the mode, so its checkboxes never came and the
 * test timed out (#2326). The cause wasn't reproduced; a lost click before hydration was ruled out.
 * So the click is retried, only while the button still says Edit stack (it's a toggle, and a
 * second click would turn the mode off), and a retry is noted in the report, so a click the app
 * really drops shows up there rather than passing unseen.
 */
async function enterEditStack(page: Page) {
  const edit = page.getByRole('button', { name: 'Edit stack' });
  const done = page.getByRole('button', { name: 'Done' });
  let clicks = 0;
  await expect(async () => {
    if (await edit.isVisible()) {
      await edit.click({ timeout: 2_000 });
      clicks++;
    }
    await expect(done).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 20_000 });
  if (clicks > 1) {
    const description = `Edit stack took ${clicks} clicks (#2326)`;
    test.info().annotations.push({ type: 'edit-stack-retry', description });
    // Annotations show only in the HTML or JSON report; the line reporter prints this.
    console.warn(`[edit-stack-retry] ${description}`);
  }
}

test('supplements page shows the lift day, and its detail panel opens, traps focus and closes on Esc', async ({ page }) => {
  await page.goto('/supplements');
  await expect(page.getByRole('heading', { name: 'What I’m on' })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Primary' }).getByRole('link', { name: 'Supplements' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Workout · Lift day' })).toBeVisible();
  await expect(page.getByText('Nothing intra-workout')).toBeVisible();
  // The late-stimulant advisory is a sentence on the row, not only a tint.
  await expect(page.getByText('Stimulant at 4:30 PM, after your 3:00 PM caffeine cutoff')).toBeVisible();

  const row = page.getByRole('button', { name: /Nutricost Pre-X/ });
  await row.click();
  const dialog = page.getByRole('dialog', { name: 'Nutricost Pre-X' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('heading', { name: 'Worth a look' })).toBeVisible();

  // Tab never reaches the page behind a modal dialog. Past the dialog's last control Chromium moves
  // focus to the browser itself (nothing focused in the document), so check every stop rather than
  // counting Tabs to one control, which breaks whenever the panel gains a button.
  let insideStops = 0;
  for (let i = 0; i < 8; i++) {
    await page.keyboard.press('Tab');
    const where = await page.evaluate(() => {
      const active = document.activeElement;
      if (!active || active === document.body) return 'none';
      return document.querySelector('dialog[open]')?.contains(active) ? 'inside' : 'outside';
    });
    expect(where).not.toBe('outside');
    if (where === 'inside') insideStops++;
  }
  expect(insideStops).toBeGreaterThan(0);

  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(row).toBeFocused();
});

test('supplements page switches to the rest day', async ({ page }) => {
  await page.goto('/supplements');
  await page.getByRole('button', { name: 'Rest day' }).click();
  await expect(page.getByText('Nothing workout-specific on rest days.')).toBeVisible();
  await expect(page.getByText('None on this day')).toBeVisible();
});

test('adds a supplement from the shared catalog: autofill, suggested fields, and the new row', async ({ page }) => {
  await page.goto('/supplements');
  // The mockup's entry point: the Workout card's add starts on pre-workout, so a daily catalog
  // entry re-slots it, and the slot is the sixth filled field.
  await page.getByRole('button', { name: '+ Add to this day' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add supplement' });
  await expect(dialog.getByLabel('Name')).toBeFocused();

  await dialog.getByLabel('Name').fill('creatine');
  await expect(dialog.getByRole('status')).toContainText('Filled 6 fields from the shared catalog');
  await expect(dialog.getByLabel(/^Key compound/)).toHaveValue('Creatine monohydrate');
  await expect(dialog.getByLabel(/^Amount/)).toHaveValue('5 g');
  await expect(dialog.getByLabel('Store (link 1)')).toHaveValue('Search Amazon');
  await expect(dialog.getByText('SUGGESTED')).toHaveCount(6);

  await dialog.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(dialog).toBeHidden();
  const row = page.getByRole('button', { name: /creatine/ });
  await expect(row).toBeVisible();
  await expect(row).toContainText('5 g');
});

test('a name that is not in the shared catalog says so, and fills nothing', async ({ page }) => {
  await page.goto('/supplements');
  await page.getByRole('button', { name: '+ Add daily item' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add supplement' });
  await dialog.getByLabel('Name').fill('zzz');
  await expect(dialog.getByText('Not in the shared catalog.')).toBeVisible();
  await expect(dialog.getByLabel(/^Key compound/)).toHaveValue('');
});

test('a name the shared catalog lacks fills from a product label, and the form says so', async ({ page }) => {
  await page.goto('/supplements');
  await page.getByRole('button', { name: '+ Add daily item' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add supplement' });
  await dialog.getByLabel('Name').fill('Beetroot powder');
  const status = dialog.getByRole('status');
  await expect(status).toContainText(/Filled \d+ fields? from a product label/);
  await expect(dialog.getByLabel(/^Key compound/)).toHaveValue('Beetroot');
  await expect(dialog.getByLabel(/^Amount/)).toHaveValue('1 scoop (10 g)');
  await expect(status.getByRole('link', { name: 'NIH Dietary Supplement Label Database' })).toBeVisible();
  await expect(dialog.getByText('AI · unverified')).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: 'Suggest with AI' })).toHaveCount(0);
});

test('Suggest with AI fills an unverified item, which counts once confirmed in its detail panel', async ({ page }) => {
  await page.goto('/supplements');
  await page.getByRole('button', { name: '+ Add daily item' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add supplement' });
  await dialog.getByLabel('Name').fill('Tart cherry');
  const status = dialog.getByRole('status');
  await expect(status).toContainText('Not in the shared catalog.');
  await expect(status).toContainText('No matching product label either.');

  await dialog.getByRole('button', { name: 'Suggest with AI' }).click();
  const banner = status.getByText(/from an AI suggestion/);
  await expect(banner).toBeVisible();
  await expect(banner).toBeFocused();
  await expect(dialog.getByLabel(/^Key compound/)).toHaveValue('Anthocyanins');
  await expect(dialog.getByLabel(/^Key compound/).locator('xpath=ancestor::label')).toContainText('AI · unverified');
  await expect(dialog.getByLabel(/^Slot/)).toHaveValue('pm');
  await dialog.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(dialog).toBeHidden();

  const row = page.getByRole('button', { name: /Tart cherry/ });
  await expect(row).toContainText('unverified, not counted');
  await row.click();
  const detail = page.getByRole('dialog', { name: 'Tart cherry' });
  await expect(detail.getByText('AI · unverified')).toBeVisible();
  await detail.getByRole('button', { name: 'Confirm' }).click();
  await expect(detail.getByRole('status')).toHaveText('Confirmed. It now counts in your totals.');
  await expect(detail.getByRole('heading', { name: 'Tart cherry' })).toBeFocused();
  await expect(detail.getByRole('button', { name: 'Confirm' })).toHaveCount(0);
  await expect(detail.getByText('AI · unverified')).toHaveCount(0);

  await page.keyboard.press('Escape');
  await expect(detail).toBeHidden();
  await expect(row).toBeVisible();
  await expect(row).not.toContainText('unverified, not counted');
});

test('Edit stack: ticking a row and moving it with the bulk bar puts it in the new slot', async ({ page }) => {
  await page.goto('/supplements');
  const daily = page.getByRole('region', { name: 'Every day' });
  await expect(daily.getByRole('heading', { name: 'Morning' })).toBeVisible();
  await expect(daily.getByRole('heading', { name: 'Night' })).toHaveCount(0);

  await enterEditStack(page);
  await page.getByRole('checkbox', { name: 'Select Glycine' }).check();
  const bar = page.getByRole('region', { name: 'Selected items' });
  await expect(bar).toContainText('1 selected');

  await bar.getByRole('button', { name: 'Move to…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Move 1 row' });
  await dialog.getByLabel('Slot').selectOption('pm');
  await dialog.getByRole('button', { name: 'Move' }).click();

  await expect(dialog).toBeHidden();
  await expect(bar).toBeHidden();
  const night = daily.getByRole('heading', { name: 'Night' });
  await expect(night).toBeVisible();
  await expect(daily.getByRole('heading', { name: 'Morning' })).toHaveCount(0);
});

for (const viewport of [
  { width: 1280, height: 800 },
  { width: 375, height: 812 },
]) {
  test(`Edit stack: Select all ticks a card's rows, at ${viewport.width}px, with a 24px target (#2309)`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.goto('/supplements');
    await enterEditStack(page);
    // The Workout card has two rows in the mock stack.
    const card = page.getByRole('region', { name: /^Workout/ });
    const selectAll = page.getByRole('checkbox', { name: 'Select all in Workout' });
    // The label around the box is the target (WCAG 2.2 SC 2.5.8).
    const target = await card.locator('label', { has: selectAll }).boundingBox();
    expect(target?.width).toBeGreaterThanOrEqual(24);
    expect(target?.height).toBeGreaterThanOrEqual(24);

    await selectAll.check();
    const rows = card.getByRole('checkbox', { name: /^Select (?!all)/ });
    const count = await rows.count();
    expect(count).toBeGreaterThan(1);
    for (let i = 0; i < count; i++) await expect(rows.nth(i)).toBeChecked();
    await expect(page.getByRole('region', { name: 'Selected items' })).toContainText(`${count} selected`);

    await selectAll.uncheck();
    await expect(page.getByRole('region', { name: 'Selected items' })).toBeHidden();
  });
}

test('Edit stack: Remove takes the ticked items off the page in one write', async ({ page }) => {
  const removes: string[] = [];
  page.on('request', (r) => {
    if (r.method() === 'POST' && new URL(r.url()).pathname === '/v1/supplements/items/remove') removes.push(r.postData() ?? '');
  });
  await page.goto('/supplements');
  await enterEditStack(page);
  await page.getByRole('checkbox', { name: 'Select Glycine' }).check();
  await page.getByRole('checkbox', { name: /^Select Nutricost Pre-X/ }).check();
  const bar = page.getByRole('region', { name: 'Selected items' });
  await bar.getByRole('button', { name: 'Remove' }).click();
  await bar.getByRole('button', { name: 'Tap again to remove 2 items' }).click();

  await expect(bar).toBeHidden();
  await expect(page.getByRole('checkbox', { name: 'Select Glycine' })).toHaveCount(0);
  await expect(page.getByRole('checkbox', { name: /^Select Nutricost Pre-X/ })).toHaveCount(0);
  expect(removes).toHaveLength(1);
});

test('Edit stack: Combine with a mix and an item both ticked adds the item to the mix, with no split (#2314)', async ({ page }) => {
  await page.goto('/supplements');
  await enterEditStack(page);
  const bar = page.getByRole('region', { name: 'Selected items' });
  await page.getByRole('checkbox', { name: 'Select Glycine' }).check();
  await page.getByRole('checkbox', { name: /^Select Quest protein/ }).check();
  await bar.getByRole('button', { name: 'Combine into mix…' }).click();
  const combine = page.getByRole('dialog', { name: 'Combine into a mix' });
  await combine.getByLabel('Mix name').fill('Shake');
  await combine.getByRole('button', { name: 'Combine' }).click();
  await expect(combine).toBeHidden();

  await page.getByRole('checkbox', { name: /^Select Shake/ }).check();
  await page.getByRole('checkbox', { name: /^Select Nutricost Pre-X/ }).check();
  await bar.getByRole('button', { name: 'Combine into mix…' }).click();
  const add = page.getByRole('dialog', { name: 'Add to Shake' });
  await expect(add).toContainText('Nutricost Pre-X joins Shake');
  await expect(add.getByLabel('Mix name')).toHaveCount(0);
  await add.getByRole('button', { name: 'Add to Shake' }).click();
  await expect(add).toBeHidden();
  await expect(page.getByRole('checkbox', { name: /^Select Nutricost Pre-X/ })).toHaveCount(0);
  await expect(page.getByTestId('supp-announcement')).toHaveText('Added Nutricost Pre-X to Shake.');
});

test('Edit stack: Combine with one item ticked adds it to the page’s mix, whose panel lists it and splits it back (#2314)', async ({ page }) => {
  const adds: string[] = [];
  page.on('request', (r) => {
    if (r.method() === 'POST' && /\/v1\/supplements\/mixes\/[^/]+\/parts$/.test(new URL(r.url()).pathname)) adds.push(r.postData() ?? '');
  });
  await page.goto('/supplements');
  await enterEditStack(page);
  const bar = page.getByRole('region', { name: 'Selected items' });

  // Make a mix first, the way the lifter would.
  await page.getByRole('checkbox', { name: 'Select Glycine' }).check();
  await page.getByRole('checkbox', { name: /^Select Quest protein/ }).check();
  await bar.getByRole('button', { name: 'Combine into mix…' }).click();
  const combine = page.getByRole('dialog', { name: 'Combine into a mix' });
  await combine.getByLabel('Mix name').fill('Shake');
  await combine.getByRole('button', { name: 'Combine' }).click();
  await expect(combine).toBeHidden();

  // Then add Pre-X to it by ticking Pre-X alone: the dialog offers the page's one mix and asks for no name.
  await page.getByRole('checkbox', { name: /^Select Nutricost Pre-X/ }).check();
  await bar.getByRole('button', { name: 'Combine into mix…' }).click();
  const add = page.getByRole('dialog', { name: 'Add to Shake' });
  await expect(add).toContainText('Nutricost Pre-X joins Shake');
  await expect(add.getByLabel('Mix name')).toHaveCount(0);
  await add.getByRole('button', { name: 'Add to Shake' }).click();

  await expect(add).toBeHidden();
  await expect(page.getByRole('checkbox', { name: /^Select Nutricost Pre-X/ })).toHaveCount(0);
  await expect(page.getByRole('checkbox', { name: /^Select Shake/ }).first()).toBeVisible();
  expect(adds).toHaveLength(1);

  // The mix's panel lists all three, and Split puts them back as separate items.
  await page.getByRole('button', { name: 'Done' }).click();
  await page.getByRole('button', { name: /^Shake/ }).first().click();
  const panel = page.getByRole('dialog', { name: 'Shake' });
  const inMix = panel.locator('section', { has: page.getByRole('heading', { name: 'In this mix' }) });
  await expect(inMix.getByRole('listitem')).toHaveText([/Quest protein|Glycine/, /Quest protein|Glycine/, 'Nutricost Pre-X']);
  await panel.getByRole('button', { name: 'Split into 3 items' }).click();
  await expect(panel).toBeHidden();
  await expect(page.getByTestId('supp-announcement')).toHaveText('Split Shake into 3 items.');
  await expect(page.getByRole('button', { name: /Nutricost Pre-X/ })).toBeVisible();
});

test('replaces an item into Pending: the new item is added and the replaced one moves to Pending', async ({ page }) => {
  await page.goto('/supplements');
  await page.getByRole('button', { name: /Nutricost Pre-X/ }).click();
  await page.getByRole('dialog', { name: 'Nutricost Pre-X' }).getByRole('button', { name: 'Replace with…' }).click();
  const form = page.getByRole('dialog', { name: 'Add supplement' });
  const group = form.getByRole('group', { name: 'Replace what you already take?' });
  await expect(group.getByText('You chose to replace this')).toBeVisible();
  await expect(group.getByRole('radio', { name: /Move them to Pending/ })).toBeChecked();

  await form.getByLabel('Name').fill('Pre-Y');
  await form.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(form).toBeHidden();

  await expect(page.getByRole('button', { name: /Pre-Y/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /Nutricost Pre-X/ })).toBeHidden();
  await page.getByRole('button', { name: /Pending · 2/ }).click();
  await expect(page.getByRole('button', { name: /Nutricost Pre-X/ })).toBeVisible();
});

test('History: restores a removed item, which returns to the stack', async ({ page }) => {
  await page.goto('/supplements');
  await enterEditStack(page);
  await page.getByRole('checkbox', { name: 'Select Glycine' }).check();
  const bar = page.getByRole('region', { name: 'Selected items' });
  // The first tap asks, the second removes.
  await bar.getByRole('button', { name: 'Remove' }).click();
  await bar.getByRole('button', { name: /Tap again to remove/ }).click();
  await expect(page.getByRole('checkbox', { name: 'Select Glycine' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Done' }).click();

  const history = page.getByRole('button', { name: 'History' });
  await history.click();
  const dialog = page.getByRole('dialog', { name: 'Supplement history' });
  const onThen = dialog.getByRole('region', { name: 'What was I on?' }).getByRole('listitem');
  const changes = dialog.getByRole('region', { name: 'Changes' }).getByRole('listitem');
  await expect(onThen.filter({ hasText: /^Glycine — / })).toHaveCount(0);
  const removed = changes.filter({ hasText: 'Removed Glycine' });
  await removed.getByRole('button', { name: 'Restore Glycine' }).click();

  await expect(dialog.getByTestId('history-announcement')).toHaveText('Restored Glycine.');
  await expect(changes.first()).toContainText('Restored Glycine');
  await expect(dialog.getByRole('button', { name: 'Restore Glycine' })).toHaveCount(0);
  // Today's stack, read again, has it back.
  await expect(onThen.filter({ hasText: /^Glycine — 3 g · Morning$/ })).toHaveCount(1);

  await dialog.getByRole('button', { name: 'Close' }).click();
  await expect(dialog).toBeHidden();
  await expect(history).toBeFocused();
  await expect(page.getByRole('button', { name: /^Glycine/ })).toBeVisible();
});

test('Import from Google Sheets: reviewed rows are added, focus returns to Import, and History notes the import', async ({ page }) => {
  await page.goto('/supplements');
  const importButton = page.getByRole('button', { name: 'Import', exact: true });
  await importButton.click();
  const dialog = page.getByRole('dialog', { name: 'Import supplements' });
  await dialog.getByRole('button', { name: 'From Google Sheets' }).click();
  await dialog.getByLabel('Google Sheets link').fill('https://docs.google.com/spreadsheets/d/abc/edit');
  await dialog.getByRole('button', { name: 'Read sheet' }).click();

  await expect(dialog.getByRole('heading', { name: 'Pick a tab' })).toBeFocused();
  await expect(dialog.getByRole('listitem').filter({ hasText: 'Supplements' })).toContainText('3 rows');
  await dialog.getByRole('button', { name: 'Supplements' }).click();

  await expect(dialog.getByRole('heading', { name: 'Review rows' })).toBeFocused();
  await expect(dialog.getByLabel('Melatonin (row 2)')).toHaveValue('active');
  await dialog.getByLabel('Nitrates (row 4)').selectOption('skip');
  await dialog.getByRole('button', { name: 'Import 2 items' }).click();

  await expect(dialog).toBeHidden();
  await expect(importButton).toBeFocused();
  await expect(page.getByTestId('supp-announcement')).toHaveText('Imported 2 items.');
  const daily = page.getByRole('region', { name: 'Every day' });
  await expect(daily.getByRole('button', { name: /^Melatonin/ })).toBeVisible();
  await expect(daily.getByRole('button', { name: /^Iron/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Nitrates/ })).toHaveCount(0);

  await page.getByRole('button', { name: 'History' }).click();
  const history = page.getByRole('dialog', { name: 'Supplement history' });
  const added = history.getByRole('region', { name: 'Changes' }).getByRole('listitem').filter({ hasText: 'Added Melatonin' });
  await expect(added).toContainText('Imported from Supplements');
});

test('Import from a pasted CSV: a new row is added and a row naming an item updates it (#2216)', async ({ page }) => {
  await page.goto('/supplements');
  const importButton = page.getByRole('button', { name: 'Import', exact: true });
  await importButton.click();
  const dialog = page.getByRole('dialog', { name: 'Import supplements' });
  await dialog.getByRole('button', { name: 'From a CSV file or pasted copy' }).click();
  await expect(dialog.getByRole('heading', { name: 'Choose a file or paste' })).toBeFocused();
  await dialog
    .getByLabel(/^Or paste/)
    .fill('Product,Manufacturer,Purpose,Dosage\r\nZinc picolinate,Thorne,Immune support,Night 15 mg\r\nGlycine,,Sleep quality,Morning 3 g\r\n');
  await dialog.getByRole('button', { name: 'Read pasted copy' }).click();

  await expect(dialog.getByRole('heading', { name: 'Review rows' })).toBeFocused();
  await expect(dialog.getByLabel('Zinc picolinate (line 2)')).toHaveValue('active');
  await expect(dialog.getByLabel('Glycine (line 3)')).toHaveValue('update');
  await dialog.getByRole('button', { name: 'Import 2 rows' }).click();

  await expect(dialog).toBeHidden();
  await expect(importButton).toBeFocused();
  await expect(page.getByTestId('supp-announcement')).toHaveText('Imported 1 item and updated 1 item.');
  await expect(page.getByRole('button', { name: /^Zinc picolinate/ })).toBeVisible();
  await page.getByRole('button', { name: /^Glycine/ }).click();
  await expect(page.getByRole('dialog', { name: 'Glycine' }).getByText('Sleep quality')).toBeVisible();
});

test('History: a Lift History link opens it at the date, which before the log starts says so', async ({ page }) => {
  await page.goto('/supplements?history=2026-11-01');
  const dialog = page.getByRole('dialog', { name: 'Supplement history' });
  await expect(dialog.getByLabel('Date')).toHaveValue('2026-11-01');
  await expect(dialog.getByText('0 items active at the end of that day. History starts on Nov 18, 2026.')).toBeVisible();
  await dialog.getByRole('button', { name: 'Close' }).click();
  await expect(page).toHaveURL(/\/supplements$/);
  await expect(page.getByRole('button', { name: 'History' })).toBeFocused();
});

test('closing Add supplement with × returns focus to the add button that opened it', async ({ page }) => {
  await page.goto('/supplements');
  const add = page.getByRole('button', { name: '+ Add to this day' }).first();
  await add.click();
  const dialog = page.getByRole('dialog', { name: 'Add supplement' });
  await expect(dialog.getByLabel('Name')).toBeFocused();

  await dialog.getByRole('button', { name: 'Close' }).first().click();
  await expect(dialog).toBeHidden();
  await expect(add).toBeFocused();
});

test('saving an edit from a row’s detail panel returns focus to that row', async ({ page }) => {
  await page.goto('/supplements');
  const row = page.getByRole('button', { name: /Nutricost Pre-X/ });
  await row.click();
  const detail = page.getByRole('dialog', { name: 'Nutricost Pre-X' });
  await detail.getByRole('button', { name: 'Edit', exact: true }).click();
  const form = page.getByRole('dialog', { name: 'Edit Nutricost Pre-X' });
  await form.getByLabel('Timing').fill('30 min before training');
  await form.getByRole('button', { name: 'Save' }).click();

  await expect(form).toBeHidden();
  await expect(detail).toBeHidden();
  await expect(row).toBeFocused();
});

test('an edit saves the manufacturer and purpose, and the detail panel shows them (#2214)', async ({ page }) => {
  await page.goto('/supplements');
  const row = page.getByRole('button', { name: /Nutricost Pre-X/ });
  await row.click();
  const detail = page.getByRole('dialog', { name: 'Nutricost Pre-X' });
  await detail.getByRole('button', { name: 'Edit', exact: true }).click();
  const form = page.getByRole('dialog', { name: 'Edit Nutricost Pre-X' });
  await form.getByLabel('Manufacturer').fill('Nutricost');
  await form.getByLabel(/^Purpose/).fill('Energy before training');
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(form).toBeHidden();

  await row.click();
  await expect(detail.getByText('Manufacturer', { exact: true })).toBeVisible();
  await expect(detail.getByText('Energy before training')).toBeVisible();
});

test('an edit with text in Protein per serving isn’t saved: the browser refuses it (#2344)', async ({ page }) => {
  const writes: string[] = [];
  page.on('request', (r) => {
    if (['PATCH', 'PUT'].includes(r.method()) && new URL(r.url()).pathname.startsWith('/v1/supplements/items/')) writes.push(r.url());
  });
  await page.goto('/supplements');
  await page.getByRole('button', { name: /^Quest protein/ }).click();
  await page.getByRole('dialog', { name: /^Quest protein/ }).getByRole('button', { name: 'Edit', exact: true }).click();
  const form = page.getByRole('dialog', { name: /^Edit Quest protein/ });
  const protein = form.getByLabel(/^Protein per serving/);
  // fill() refuses text in a number field; typed, it leaves the field holding something that isn't a number,
  // which the page reads as blank, and an edit would save as 0.
  await protein.click();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('-');
  await form.getByRole('button', { name: 'Save' }).click();

  await expect(form).toBeVisible();
  await expect(protein).toBeFocused();
  expect(writes).toEqual([]);
});

test('Export downloads a dated CSV of the ticked columns, one row per item (#2215)', async ({ page }) => {
  await page.goto('/supplements');
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Export your supplements' });
  await expect(dialog.getByRole('checkbox', { name: 'Product' })).toBeChecked();
  await expect(dialog.getByRole('checkbox', { name: 'Links' })).not.toBeChecked();

  const [download] = await Promise.all([page.waitForEvent('download'), dialog.getByRole('button', { name: 'Download CSV' }).click()]);
  expect(download.suggestedFilename()).toMatch(/^supplements-\d{4}-\d{2}-\d{2}\.csv$/);
  const path = await download.path();
  const text = readFileSync(path, 'utf8');
  const [header, ...rows] = text.replace(/^\u{FEFF}/u, '').trimEnd().split('\r\n');
  expect(header).toBe('Product,Manufacturer,Compound,Purpose,Dosage,Timing,Short note,Long note');
  expect(rows.some((r) => r.startsWith('Nutricost Pre-X,'))).toBe(true);
  await expect(dialog.getByRole('status')).toHaveText(/^Saving supplements-.*\.csv\. Your browser shows it in its downloads\.$/);
});

const PHONE = { width: 375, height: 812 };

test('Export previews the fullest item as Copy as text writes it, five lines at most on a phone, with no sideways scroll at 320px (#2246)', async ({ page }) => {
  await page.setViewportSize(PHONE);
  await page.goto('/supplements');
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Export your supplements' });
  const preview = dialog.getByRole('region', { name: 'Preview: the item that fills the most of these columns, as Copy as text writes it' });
  // The default columns: Manufacturer, Short note and Long note are blank, so they have no line;
  // Purpose falls back to the catalog's use.
  await expect(preview).toHaveText(
    'Nutricost Pre-X\n  Compound: 300 mg caffeine\n  Purpose: Alertness and focus before a hard session\n  Dosage: Pre-workout 1 scoop (Lift day)\n  Timing: 30–60 min before',
    { useInnerText: true },
  );

  // Every column ticked: the text is longer than five lines, and the box still stands five lines tall at most.
  await dialog.getByRole('button', { name: 'Tick all' }).click();
  await expect(preview).toContainText('Ingredients: Caffeine 300 mg');
  const size = await preview.evaluate((el) => {
    const s = getComputedStyle(el);
    const chrome = [s.paddingTop, s.paddingBottom, s.borderTopWidth, s.borderBottomWidth].reduce((sum, v) => sum + parseFloat(v), 0);
    return { lines: (el.getBoundingClientRect().height - chrome) / parseFloat(s.lineHeight), scrolls: el.scrollHeight > el.clientHeight };
  });
  expect(size.lines).toBeLessThanOrEqual(5.05);
  expect(size.scrolls).toBe(true);

  // Reflow (WCAG 2.2 SC 1.4.10): at 320px neither the preview nor the dialog scrolls sideways.
  await page.setViewportSize({ width: 320, height: 640 });
  for (const box of [preview, dialog]) {
    const { scrollWidth, clientWidth } = await box.evaluate((el) => ({ scrollWidth: el.scrollWidth, clientWidth: el.clientWidth }));
    expect(scrollWidth).toBeLessThanOrEqual(clientWidth);
  }
});

for (const viewport of [{ width: 1280, height: 800 }, PHONE]) {
  test(`a name the catalog lacks doesn't move the fields below Name, at ${viewport.width}px (#2223)`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.goto('/supplements');
    await page.getByRole('button', { name: '+ Add daily item' }).click();
    const dialog = page.getByRole('dialog', { name: 'Add supplement' });
    const manufacturer = dialog.getByLabel('Manufacturer');
    const before = await manufacturer.boundingBox();
    // The catalog and the product label both miss, so every miss message and Suggest with AI show.
    await dialog.getByLabel('Name').fill('Tart cherry');
    await expect(dialog.getByRole('status')).toContainText('No matching product label either.');
    await expect(dialog.getByRole('button', { name: 'Suggest with AI' })).toBeVisible();
    expect((await manufacturer.boundingBox())?.y).toBe(before?.y);
  });
}

test('on a phone the detail panel keeps × on the title’s line (#2224)', async ({ page }) => {
  await page.setViewportSize(PHONE);
  await page.goto('/supplements');
  await page.getByRole('button', { name: /Nutricost Pre-X/ }).click();
  const detail = page.getByRole('dialog', { name: 'Nutricost Pre-X' });
  const title = await detail.getByRole('heading', { name: 'Nutricost Pre-X' }).boundingBox();
  const close = await detail.getByRole('button', { name: 'Close' }).boundingBox();
  if (!title || !close) throw new Error('the title or × has no box');
  // The × starts on the title's first line, to its right.
  expect(Math.abs(close.y - title.y)).toBeLessThan(8);
  expect(close.x).toBeGreaterThanOrEqual(title.x + title.width);
});

test('at 320px the detail panel keeps × on the title’s line, for an item and a mix, with Edit under the title (#2341)', async ({ page, request }) => {
  const created = await request.post(`${MOCK_API}/v1/supplements/mixes?today=2026-12-01`, {
    data: { name: 'Morning shake', itemIds: ['quest', 'glycine'] },
  });
  expect(created.ok()).toBe(true);
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto('/supplements');
  for (const name of ['Nutricost Pre-X', 'Morning shake']) {
    await page.getByRole('button', { name: new RegExp(`^${name}`) }).first().click();
    const detail = page.getByRole('dialog', { name });
    const title = await detail.getByRole('heading', { name }).boundingBox();
    const close = await detail.getByRole('button', { name: 'Close' }).boundingBox();
    const edit = await detail.getByRole('button', { name: 'Edit' }).boundingBox();
    if (!title || !close || !edit) throw new Error(`${name}: the title, × or Edit has no box`);
    // The × shares the title's line: their vertical ranges overlap, and it sits to the title's right.
    expect(close.y, name).toBeLessThan(title.y + title.height);
    expect(close.y + close.height, name).toBeGreaterThan(title.y);
    expect(close.x, name).toBeGreaterThanOrEqual(title.x + title.width);
    // Edit is on a line under the title, inside the panel.
    expect(edit.y, name).toBeGreaterThanOrEqual(title.y + title.height);
    expect(edit.x + edit.width, name).toBeLessThanOrEqual(320);
    await detail.getByRole('button', { name: 'Close' }).click();
    await expect(detail).toBeHidden();
  }
});

test('on a phone the form’s Add and Save are in view as it opens (#2224)', async ({ page }) => {
  await page.setViewportSize(PHONE);
  await page.goto('/supplements');
  await page.getByRole('button', { name: '+ Add daily item' }).click();
  const add = page.getByRole('dialog', { name: 'Add supplement' });
  await expect(add.getByRole('button', { name: 'Add', exact: true })).toBeInViewport({ ratio: 1 });
  await add.getByRole('button', { name: 'Close' }).click();

  await page.getByRole('button', { name: /Nutricost Pre-X/ }).click();
  await page.getByRole('dialog', { name: 'Nutricost Pre-X' }).getByRole('button', { name: 'Edit' }).click();
  const edit = page.getByRole('dialog', { name: 'Edit Nutricost Pre-X' });
  await expect(edit.getByRole('button', { name: 'Save' })).toBeInViewport({ ratio: 1 });
});

// The hard case for WCAG 2.4.11: a field already inside the dialog's scroll area but under the
// pinned footer. A browser scrolls a focused field only when it isn't in that area, so without
// room kept for the footer it would stay hidden. Focus the field before it, then Tab to it.
async function expectTabbedFieldClearOfFooter(page: Page, dialog: Locator) {
  const target = await dialog.evaluate((el) => {
    const footerTop = el.querySelector('button[type="submit"]')?.parentElement?.parentElement?.getBoundingClientRect().top ?? 0;
    const fields = [...el.querySelectorAll<HTMLElement>('form input, form select, form textarea')].filter((f) => !f.closest('[class*="formFooter"]'));
    const i = fields.findIndex((f) => f.getBoundingClientRect().bottom > footerTop);
    if (i < 1) return null;
    fields[i - 1].focus();
    fields[i].setAttribute('data-tab-target', '');
    return fields[i].getBoundingClientRect().top < el.getBoundingClientRect().bottom ? 'in scroll area' : 'below';
  });
  expect(target).toBe('in scroll area');
  await page.keyboard.press('Tab');
  const field = dialog.locator('[data-tab-target]');
  await expect(field).toBeFocused();
  const fieldBox = await field.boundingBox();
  const footerTop = await dialog.evaluate((el) => el.querySelector('button[type="submit"]')?.parentElement?.parentElement?.getBoundingClientRect().top);
  if (!fieldBox || footerTop === undefined) throw new Error('the field or the footer has no box');
  expect(fieldBox.y + fieldBox.height).toBeLessThanOrEqual(footerTop);
}

test('on a phone a field tabbed to is not hidden behind the form’s pinned buttons (WCAG 2.4.11)', async ({ page }) => {
  await page.setViewportSize(PHONE);
  await page.goto('/supplements');
  await page.getByRole('button', { name: '+ Add daily item' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add supplement' });
  await expect(dialog.getByRole('button', { name: 'Add', exact: true })).toBeInViewport();
  await expectTabbedFieldClearOfFooter(page, dialog);
});

test('on a phone a field tabbed to after a save error is not hidden behind the taller footer (WCAG 2.4.11)', async ({ page }) => {
  await page.setViewportSize(PHONE);
  await page.goto('/supplements');
  await page.getByRole('button', { name: '+ Add daily item' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add supplement' });
  await dialog.getByLabel('Name').fill('Zzz zinc');
  await dialog.getByRole('button', { name: '+ Add link' }).click();
  await dialog.getByLabel(/Web address/).fill('not a link');
  await dialog.getByRole('button', { name: 'Add', exact: true }).click();
  // The error sits in the footer above the buttons, and this one wraps on a phone, so the footer
  // is at its tallest while it shows.
  await expect(dialog.getByRole('alert')).toContainText('A product link must be a web address');
  await dialog.evaluate((el) => { el.scrollTop = 0; });
  await expectTabbedFieldClearOfFooter(page, dialog);
});

test('renaming an item to a name the catalog lacks doesn’t move the edit form’s fields (#2223)', async ({ page }) => {
  await page.setViewportSize(PHONE);
  await page.goto('/supplements');
  await page.getByRole('button', { name: /Nutricost Pre-X/ }).click();
  await page.getByRole('dialog', { name: 'Nutricost Pre-X' }).getByRole('button', { name: 'Edit' }).click();
  const dialog = page.getByRole('dialog', { name: 'Edit Nutricost Pre-X' });
  const manufacturer = dialog.getByLabel('Manufacturer');
  const before = await manufacturer.boundingBox();
  await dialog.getByLabel('Name').fill('Zzz pre-workout');
  await expect(dialog.getByRole('status')).toContainText('Not in the shared catalog.');
  expect((await manufacturer.boundingBox())?.y).toBe(before?.y);
});

test('on a phone the Edit stack selection bar’s buttons take two lines and it hides no Pending row (#2320)', async ({ page }) => {
  await page.setViewportSize(PHONE);
  await page.goto('/supplements');
  await enterEditStack(page);
  await page.getByRole('checkbox', { name: 'Select Glycine' }).check();
  const bar = page.getByRole('region', { name: 'Selected items' });
  await expect(bar).toContainText('1 selected');

  // The count's line (#2660), then two lines of buttons at most: two button heights, the gaps
  // between the three lines, and the bar's padding.
  const barBox = await bar.boundingBox();
  const buttonBox = await bar.getByRole('button', { name: 'Clear' }).boundingBox();
  const countBox = await bar.getByText('1 selected').boundingBox();
  if (!barBox || !buttonBox || !countBox) throw new Error('the bar, its count or Clear has no box');
  const { padding, gap, buttonGap } = await bar.evaluate((el) => {
    const s = getComputedStyle(el);
    const buttons = getComputedStyle(el.children[1]);
    return { padding: parseFloat(s.paddingTop) + parseFloat(s.paddingBottom), gap: parseFloat(s.rowGap) || 0, buttonGap: parseFloat(buttons.rowGap) || 0 };
  });
  expect(barBox.height).toBeLessThanOrEqual(countBox.height + gap + 2 * buttonBox.height + buttonGap + padding + 1);

  // A guard, not the fix's proof: the bar is sticky in the page's flow, so at the page's end it rests
  // below the last card, and with this small stack the row cleared even the old four-line bar. The
  // height check above is what failed before #2320's fix.
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  const lastRow = page.getByRole('region', { name: 'Pending' }).getByRole('listitem').last();
  await expect(lastRow).toBeVisible();
  const rowBox = await lastRow.boundingBox();
  const barTop = (await bar.boundingBox())?.y;
  if (!rowBox || barTop === undefined) throw new Error('the last Pending row or the bar has no box');
  expect(rowBox.y + rowBox.height).toBeLessThanOrEqual(barTop);
});

for (const viewport of [{ width: 1280, height: 800 }, PHONE]) {
  test(`Edit stack: a row control tabbed to is not hidden behind the selection bar, at ${viewport.width}px (WCAG 2.4.11, #2378)`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.goto('/supplements');
    await enterEditStack(page);
    await page.getByRole('checkbox', { name: 'Select Glycine' }).check();
    const bar = page.getByRole('region', { name: 'Selected items' });
    await expect(bar).toContainText('1 selected');

    // The hard case: a control inside the window but under the bar, which a browser doesn't scroll
    // to unless room is kept for the bar. Put one there, then Tab to it from the control before it.
    const target = page.getByRole('button', { name: 'Edit Glycine' });
    await target.evaluate((el) => {
      const barBox = document.querySelector('[aria-label="Selected items"]')!.getBoundingClientRect();
      const box = el.getBoundingClientRect();
      window.scrollBy(0, box.bottom - (barBox.top + box.height));
      const all = [...document.querySelectorAll<HTMLElement>('button, input, a[href]')];
      all[all.indexOf(el as HTMLElement) - 1].focus({ preventScroll: true });
    });
    const bottomOf = async () => {
      const box = await target.boundingBox();
      if (!box) throw new Error('the control has no box');
      return box.y + box.height;
    };
    const barTop = async () => (await bar.boundingBox())?.y ?? 0;
    expect(await bottomOf()).toBeGreaterThan(await barTop());

    await page.keyboard.press('Tab');
    await expect(target).toBeFocused();
    await expect.poll(async () => (await bottomOf()) - (await barTop())).toBeLessThanOrEqual(0);
  });

  test(`a saved item says so in view, from the end of the list, until the next tap, at ${viewport.width}px (#2379)`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.goto('/supplements');
    const padding = () => page.evaluate(() => getComputedStyle(document.documentElement).scrollPaddingBottom);
    expect(await padding()).toBe('auto');
    await page.getByRole('button', { name: '+ Add a pending item' }).click();
    const dialog = page.getByRole('dialog', { name: 'Add supplement' });
    await dialog.getByLabel('Name').fill('Zinc citrate');
    await dialog.getByRole('button', { name: 'Add', exact: true }).click();

    const message = page.getByTestId('supp-announcement');
    await expect(message).toHaveText('Added Zinc citrate.');
    await expect(message).toBeInViewport({ ratio: 1 });
    // Visible text, not the 1px box a screen reader's text sits in.
    expect((await message.boundingBox())?.height).toBeGreaterThan(20);
    expect(await padding()).not.toBe('auto');

    await page.getByRole('heading', { name: 'Supplemental protein' }).click();
    await expect(message).toHaveText('');
    expect(await padding()).toBe('auto');
  });
}

/** The page's message after a change: in view, with `text`, until the next tap clears it (#2340). */
async function expectShownUntilNextTap(page: Page, text: string) {
  const message = page.getByTestId('supp-announcement');
  await expect(message).toHaveText(text);
  await expect(message).toBeVisible();
  // Visible text, not the 1px box a screen reader's text sits in.
  expect((await message.boundingBox())?.height).toBeGreaterThan(20);
  await page.getByRole('heading', { name: 'Supplemental protein' }).click();
  await expect(message).toHaveText('');
}

test('after Combine, Add to a mix, Move and Remove focus is on the nearest row, after Split on Edit stack, and the result shows (#2333, #2340, #2660)', async ({ page }) => {
  await page.goto('/supplements');
  await enterEditStack(page);
  const bar = page.getByRole('region', { name: 'Selected items' });
  const done = page.getByRole('button', { name: 'Done' });
  const collagen = page.getByRole('checkbox', { name: /^Select Hydrolyzed collagen peptides/ });
  const shake = page.getByRole('checkbox', { name: /^Select Shake/ });

  await page.getByRole('checkbox', { name: 'Select Glycine' }).check();
  await page.getByRole('checkbox', { name: /^Select Quest protein/ }).check();
  await bar.getByRole('button', { name: 'Combine into mix…' }).click();
  const combine = page.getByRole('dialog', { name: 'Combine into a mix' });
  await combine.getByLabel('Mix name').fill('Shake');
  await combine.getByRole('button', { name: 'Combine' }).click();
  await expect(combine).toBeHidden();
  // The row after the last one combined.
  await expect(collagen).toBeFocused();
  await expectShownUntilNextTap(page, 'Combined 2 items into a mix.');

  await page.getByRole('checkbox', { name: /^Select Nutricost Pre-X/ }).check();
  await bar.getByRole('button', { name: 'Combine into mix…' }).click();
  const add = page.getByRole('dialog', { name: 'Add to Shake' });
  await add.getByRole('button', { name: 'Add to Shake' }).click();
  await expect(add).toBeHidden();
  await expect(shake.first()).toBeFocused();
  await expectShownUntilNextTap(page, 'Added Nutricost Pre-X to Shake.');

  await shake.first().check();
  await bar.getByRole('button', { name: 'Move to…' }).click();
  const move = page.getByRole('dialog', { name: 'Move 1 row' });
  await move.getByLabel('Slot').selectOption('pm');
  await move.getByRole('button', { name: 'Move' }).click();
  await expect(move).toBeHidden();
  await expect(collagen).toBeFocused();
  await expectShownUntilNextTap(page, 'Moved 1 row.');

  await collagen.check();
  await bar.getByRole('button', { name: 'Remove' }).click();
  await bar.getByRole('button', { name: 'Tap again to remove 1 item' }).click();
  await expect(bar).toBeHidden();
  // Pending was the last card, so the row before it.
  await expect(shake.last()).toBeFocused();
  await expectShownUntilNextTap(page, 'Removed 1 item.');

  await done.click();
  await page.getByRole('button', { name: /^Shake/ }).first().click();
  const panel = page.getByRole('dialog', { name: 'Shake' });
  await panel.getByRole('button', { name: 'Split into 3 items' }).click();
  await expect(panel).toBeHidden();
  await expect(page.getByRole('button', { name: 'Edit stack' })).toBeFocused();
  await expectShownUntilNextTap(page, 'Split Shake into 3 items.');
});

test('Tab and Shift+Tab stay inside the Combine dialog (#2344)', async ({ page }) => {
  await page.goto('/supplements');
  await enterEditStack(page);
  await page.getByRole('checkbox', { name: 'Select Glycine' }).check();
  await page.getByRole('checkbox', { name: /^Select Quest protein/ }).check();
  await page.getByRole('region', { name: 'Selected items' }).getByRole('button', { name: 'Combine into mix…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Combine into a mix' });
  // It opens on the field to fill, not on the × that showModal would pick.
  await expect(dialog.getByLabel('Mix name')).toBeFocused();
  const where = () =>
    page.evaluate(() => {
      const active = document.activeElement;
      if (!active || active === document.body) return 'none';
      return document.querySelector('dialog[open]')?.contains(active) ? active.getAttribute('aria-label') || active.textContent || active.tagName : 'outside';
    });
  // Five stops (×, Mix name, the radios saying whose place the mix takes, Combine, Cancel), the
  // radios an INPUT like Mix name: eight presses cross each end at least once each way.
  for (const key of ['Tab', 'Shift+Tab']) {
    const stops: string[] = [];
    for (let i = 0; i < 8; i++) {
      await page.keyboard.press(key);
      stops.push(await where());
    }
    expect(stops).not.toContain('none');
    expect(stops).not.toContain('outside');
    expect(new Set(stops)).toEqual(new Set(['Close', 'INPUT', 'Combine', 'Cancel']));
  }
  // Past Cancel, Tab comes back to ×; before ×, Shift+Tab goes to Cancel.
  await dialog.getByRole('button', { name: 'Cancel' }).focus();
  await page.keyboard.press('Tab');
  await expect(dialog.getByRole('button', { name: 'Close' })).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused();
});

for (const viewport of [{ width: 1280, height: 800 }, PHONE]) {
  test(`Edit stack: row tick-boxes and the pick-a-mix radios are 24px targets, at ${viewport.width}px (#2344)`, async ({ page, request }) => {
    // Two mixes and a plain item left over, so ticking that item asks which mix it joins.
    const post = (path: string, data: object) => request.post(`${MOCK_API}/v1/supplements/${path}?today=2026-12-01`, { data });
    const dose = { slot: 'pm', amount: '1 g', servings: 1, dayTypes: [] };
    const parts: string[] = [];
    for (const name of ['Zinc', 'Iron']) {
      const created = await post('items', { name, doses: [dose] });
      expect(created.ok()).toBe(true);
      parts.push(((await created.json()) as { id: string }).id);
    }
    expect((await post('mixes', { name: 'Shake', itemIds: ['glycine', 'quest'] })).ok()).toBe(true);
    expect((await post('mixes', { name: 'Night mix', itemIds: parts })).ok()).toBe(true);

    await page.setViewportSize(viewport);
    await page.goto('/supplements');
    await enterEditStack(page);
    const tick = page.getByRole('checkbox', { name: /^Select Nutricost Pre-X/ });
    const box = await page.locator('label', { has: tick }).boundingBox();
    expect(box?.width).toBeGreaterThanOrEqual(24);
    expect(box?.height).toBeGreaterThanOrEqual(24);

    await tick.check();
    await page.getByRole('region', { name: 'Selected items' }).getByRole('button', { name: 'Combine into mix…' }).click();
    const dialog = page.getByRole('dialog', { name: 'Add to a mix' });
    for (const name of ['Shake', 'Night mix']) {
      const row = await dialog.locator('label', { has: page.getByRole('radio', { name }) }).boundingBox();
      expect(row?.height).toBeGreaterThanOrEqual(24);
    }
  });
}

test('on a phone the last row scrolls clear of the selection bar and its message (#2344)', async ({ page }) => {
  await page.setViewportSize(PHONE);
  await page.goto('/supplements');
  await enterEditStack(page);
  await page.getByRole('checkbox', { name: 'Select Glycine' }).check();
  const bar = page.getByRole('region', { name: 'Selected items' });
  const message = page.getByTestId('supp-announcement');
  // The last row of the last card's list.
  const lastRow = page.getByRole('main').getByRole('list').last().getByRole('listitem').last();
  const clear = async () => {
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await expect(lastRow).toBeVisible();
    await expect(bar).toBeVisible();
    // Measured in one go, so a re-render between two reads can't mix old and new boxes.
    const { rowBottom, pinnedTop } = await page.evaluate(
      ([row, ...pinned]) => ({
        rowBottom: row.getBoundingClientRect().bottom,
        // The smaller top of the bar and the message; an empty message is a 1px screen-reader box, not shown.
        pinnedTop: Math.min(...pinned.map((el) => el.getBoundingClientRect()).filter((r) => r.height > 1).map((r) => r.top)),
      }),
      [await lastRow.elementHandle(), await bar.elementHandle(), await message.elementHandle()],
    );
    expect(rowBottom).toBeLessThanOrEqual(pinnedTop);
  };
  await clear();
  // Start keeps the selection, so the bar stays and the message shows above it: the pinned area at its tallest.
  await page.getByRole('button', { name: 'Start Hydrolyzed collagen peptides' }).click();
  await expect(page.getByTestId('supp-announcement')).toHaveText('Started Hydrolyzed collagen peptides.');
  // Once the refresh has moved it out of Pending, so the rows have stopped changing.
  await expect(page.getByRole('button', { name: 'Start Hydrolyzed collagen peptides' })).toHaveCount(0);
  await clear();
});

for (const viewport of [{ width: 1280, height: 800 }, PHONE]) {
  test(`Edit stack: more ticks and Remove’s first tap don’t move Remove, so a second tap in place removes, at ${viewport.width}px (#2660)`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.goto('/supplements');
    await enterEditStack(page);
    const bar = page.getByRole('region', { name: 'Selected items' });
    const remove = bar.getByRole('button', { name: /remove/i });
    // Measured from the top of the page each time, where the bar is pinned to the window's foot.
    const removeBox = async () => {
      await page.evaluate(() => window.scrollTo(0, 0));
      return remove.boundingBox();
    };
    const rows = ['Select Glycine', /^Select Quest protein/, /^Select Nutricost Pre-X/, /^Select Hydrolyzed collagen peptides/];
    await page.getByRole('checkbox', { name: rows[0] }).check();
    const first = await removeBox();
    if (!first) throw new Error('Remove has no box');
    for (const name of rows.slice(1)) {
      await page.getByRole('checkbox', { name }).check();
      expect(await removeBox()).toEqual(first);
    }

    await remove.click();
    await expect(remove).toHaveAccessibleName('Tap again to remove 4 items');
    await expect(bar.getByRole('status')).toHaveText('Tap Remove again to remove 4 items.');
    expect(await removeBox()).toEqual(first);
    // The second tap where the first one landed: it removes, rather than landing on Clear.
    await page.mouse.click(first.x + first.width / 2, first.y + first.height / 2);
    await expect(bar).toBeHidden();
    await expect(page.getByRole('checkbox', { name: 'Select Glycine' })).toHaveCount(0);
    await expect(page.getByText('Removed 4 items.')).toBeVisible();
  });
}

test('Edit stack: after Remove the page stays where the lifter was, with focus on a row (#2660)', async ({ page }) => {
  // A short phone window: the mock's few rows all sit in the page's last screenful at 812px, where
  // the page's getting shorter (the row and the bar go) would itself pull the window up, which isn't
  // a jump. And a row whose next row is in view, as in a real list: focusing an off-screen row
  // scrolls to it, as it should.
  await page.setViewportSize({ width: 375, height: 520 });
  await page.goto('/supplements');
  await enterEditStack(page);
  const row = page.getByRole('checkbox', { name: /^Select Nutricost Pre-X/ });
  await row.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await row.check();
  const rowHeight = (await page.getByRole('listitem').filter({ has: row }).boundingBox())?.height ?? 0;
  const bar = page.getByRole('region', { name: 'Selected items' });
  await bar.getByRole('button', { name: 'Remove' }).click();
  const before = await page.evaluate(() => window.scrollY);
  // Far enough down that a jump to the top would show, and far enough up that the page can keep it.
  expect(before).toBeGreaterThan(rowHeight);
  expect(await page.evaluate(() => document.documentElement.scrollHeight - innerHeight)).toBeGreaterThan(before + 300);

  await bar.getByRole('button', { name: 'Tap again to remove 1 item' }).click();
  await expect(bar).toBeHidden();
  await expect(row).toHaveCount(0);
  await expect(page.getByRole('checkbox', { name: /^Select Quest protein/ })).toBeFocused();
  expect(Math.abs((await page.evaluate(() => window.scrollY)) - before)).toBeLessThanOrEqual(rowHeight);
});

test('on a phone a pending row’s name gets at least half the row in Edit stack (#2660)', async ({ page }) => {
  await page.setViewportSize(PHONE);
  await page.goto('/supplements');
  await enterEditStack(page);
  const row = page.getByRole('region', { name: 'Pending' }).getByRole('listitem').first();
  const rowBox = await row.boundingBox();
  const nameBox = await row.getByText('Hydrolyzed collagen peptides').boundingBox();
  if (!rowBox || !nameBox) throw new Error('the pending row or its name has no box');
  expect(nameBox.width).toBeGreaterThanOrEqual(rowBox.width / 2);
});

test('Edit stack: from rows ticked by keyboard, Go to actions reaches the selection bar in a fixed few presses (#2667, #2710)', async ({ page }) => {
  await page.goto('/supplements');
  await enterEditStack(page);
  const bar = page.getByRole('region', { name: 'Selected items' });
  for (const name of [/^Select Nutricost Pre-X/, 'Select Glycine']) {
    const box = page.getByRole('checkbox', { name });
    await box.focus();
    await page.keyboard.press('Space');
    await expect(box).toBeChecked();
  }
  // From the last row ticked: Tab, Enter, Tab to Combine into mix…, wherever the row is.
  await page.keyboard.press('Tab');
  const go = page.getByRole('listitem').filter({ has: page.getByRole('checkbox', { name: 'Select Glycine' }) }).getByRole('button', { name: 'Go to actions' });
  await expect(go).toBeFocused();
  // Named on screen while focused, like Skip to main content, not a 1px box.
  await expect(go).toBeInViewport({ ratio: 1 });
  expect((await go.boundingBox())?.width).toBeGreaterThan(24);
  await page.keyboard.press('Enter');
  await expect(bar.getByRole('button', { name: 'Move to…' })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(bar.getByRole('button', { name: 'Combine into mix…' })).toBeFocused();
});

test('Edit stack is at most five Tab presses past the site navigation (#2710)', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/supplements');
  const edit = page.getByRole('button', { name: 'Edit stack' });
  await page.getByRole('navigation', { name: 'Primary' }).getByRole('link').last().focus();
  for (let tabs = 0; tabs < 5 && !(await edit.evaluate((el) => el === document.activeElement)); tabs++) await page.keyboard.press('Tab');
  await expect(edit).toBeFocused();
});

for (const colorScheme of ['light', 'dark'] as const) {
  test(`the Combine dialog’s main button shows a focus ring at least 2px thick by keyboard, ${colorScheme} theme (#2716)`, async ({ page }) => {
    await page.emulateMedia({ colorScheme });
    await page.goto('/supplements');
    await enterEditStack(page);
    await page.getByRole('checkbox', { name: 'Select Glycine' }).check();
    await page.getByRole('checkbox', { name: /^Select Quest protein/ }).check();
    await page.getByRole('region', { name: 'Selected items' }).getByRole('button', { name: 'Combine into mix…' }).click();
    const dialog = page.getByRole('dialog', { name: 'Combine into a mix' });
    await dialog.getByLabel('Mix name').fill('Shake');
    const combine = dialog.getByRole('button', { name: 'Combine' });
    for (let i = 0; i < 8 && !(await combine.evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press('Tab');
    await expect(combine).toBeFocused();
    const ring = await combine.evaluate((el) => {
      const s = getComputedStyle(el);
      return { style: s.outlineStyle, width: parseFloat(s.outlineWidth) };
    });
    expect(ring.style).not.toBe('none');
    expect(ring.width).toBeGreaterThanOrEqual(2);
  });
}
