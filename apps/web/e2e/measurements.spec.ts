import { test, expect } from './fixtures';

// History's Measurements tab (#1866): recording body measurements, a limb left and right, and a
// flat chest entry, then reading the latest values back after a reload.

// Mock API base. Host pinned to 127.0.0.1 (not localhost): IPv4-only dev servers + Windows
// localhost -> ::1 (#741). The PORT is injected per-run by playwright.config.ts (#746).
const MOCK_API = process.env.PLAYWRIGHT_MOCK_API_URL ?? 'http://127.0.0.1:3004';

test.beforeEach(async ({ request }) => {
  await request.get(`${MOCK_API}/__reset`);
});

test('records measurements and shows the latest values after a reload', async ({ page }) => {
  await page.goto('/history');
  await page.getByRole('tab', { name: 'Measurements' }).click();
  await expect(page.getByText('No measurements yet.')).toBeVisible();

  const form = page.getByRole('form', { name: 'Record measurements' });
  await form.getByLabel('Measurement date').fill('2026-12-01');
  await form.getByRole('group', { name: 'Chest: around or flat' }).getByRole('button', { name: 'Flat' }).click();
  await form.getByRole('spinbutton', { name: 'Chest (in, flat)' }).fill('20');
  await expect(form.getByText('Flat 20 in → saves 40 in around')).toBeVisible();
  await form.getByRole('button', { name: 'Upper arm: add other side', exact: true }).click();
  await form.getByRole('spinbutton', { name: 'Upper arm, left (in)', exact: true }).fill('15');
  await form.getByRole('spinbutton', { name: 'Upper arm, right (in)', exact: true }).fill('14.5');

  const putRequest = page.waitForRequest((req) => req.method() === 'PUT' && req.url().endsWith('/measurements/2026-12-01'));
  await form.getByRole('button', { name: 'Save measurements' }).click();
  expect((await putRequest).postDataJSON()).toEqual({
    values: [
      { kind: 'chest', side: 'none', value: 40, unit: 'in' },
      { kind: 'upper_arm', side: 'left', value: 15, unit: 'in' },
      { kind: 'upper_arm', side: 'right', value: 14.5, unit: 'in' },
    ],
  });
  await expect(form.getByText('Saved 3 measurements for 2026-12-01: Chest 40 in around (from 20 in flat); Upper arm (left) 15 in; Upper arm (right) 14.5 in.')).toBeVisible();

  await page.reload();
  await page.getByRole('tab', { name: 'Measurements' }).click();
  const latest = page.getByRole('table', { name: 'Latest measurements' });
  await expect(latest.getByRole('row', { name: /Chest.*40 in 2026-12-01/ })).toBeVisible();
  await expect(latest.getByRole('row', { name: /Upper arm \(left\).*15 in 2026-12-01/ })).toBeVisible();
  await expect(latest.getByRole('row', { name: /Upper arm \(right\).*14\.5 in 2026-12-01/ })).toBeVisible();
});

test('records a skinfold in mm with the length unit in inches, and charts it in mm (#2272)', async ({ page }) => {
  await page.goto('/history');
  await page.getByRole('tab', { name: 'Measurements' }).click();
  const form = page.getByRole('form', { name: 'Record measurements' });
  await form.getByLabel('Measurement date').fill('2026-12-01');
  await expect(form.getByRole('group', { name: 'Skinfolds (calipers, in mm)' })).toBeVisible();
  await form.getByRole('spinbutton', { name: 'Triceps skinfold (mm)' }).fill('12.5');
  await form.getByRole('spinbutton', { name: 'Wrist (in)' }).fill('7');

  const putRequest = page.waitForRequest((req) => req.method() === 'PUT' && req.url().endsWith('/measurements/2026-12-01'));
  await form.getByRole('button', { name: 'Save measurements' }).click();
  expect((await putRequest).postDataJSON()).toEqual({
    values: [
      { kind: 'wrist', side: 'none', value: 7, unit: 'in' },
      { kind: 'skinfold_triceps', side: 'none', value: 12.5, unit: 'mm' },
    ],
  });

  await page.reload();
  await page.getByRole('tab', { name: 'Measurements' }).click();
  const latest = page.getByRole('table', { name: 'Latest measurements' });
  await expect(latest.getByRole('row', { name: /Triceps skinfold.*12\.5 mm 2026-12-01/ })).toBeVisible();
  await page.getByRole('combobox', { name: 'Chart' }).selectOption('Triceps skinfold');
  await expect(page.getByRole('table', { name: 'Triceps skinfold by date, newest first' })).toContainText('12.5 mm');
});

test('deletes one side of a measurement after confirming, and it stays gone after a reload (#1999)', async ({ page }) => {
  await page.goto('/history');
  await page.getByRole('tab', { name: 'Measurements' }).click();
  const form = page.getByRole('form', { name: 'Record measurements' });
  await form.getByLabel('Measurement date').fill('2026-12-01');
  await form.getByRole('button', { name: 'Upper arm: add other side', exact: true }).click();
  await form.getByRole('spinbutton', { name: 'Upper arm, left (in)', exact: true }).fill('15');
  await form.getByRole('spinbutton', { name: 'Upper arm, right (in)', exact: true }).fill('14.5');
  await form.getByRole('button', { name: 'Save measurements' }).click();
  await expect(form.getByText('Saved 2 measurements for 2026-12-01: Upper arm (left) 15 in; Upper arm (right) 14.5 in.')).toBeVisible();

  const latest = page.getByRole('table', { name: 'Latest measurements' });
  await latest.getByRole('button', { name: 'Delete Upper arm (left) of 2026-12-01' }).click();
  const deleteRequest = page.waitForRequest((req) => req.method() === 'DELETE');
  await page.getByRole('button', { name: 'Confirm delete: Upper arm (left) of 2026-12-01' }).click();
  expect((await deleteRequest).url()).toMatch(/\/measurements\/2026-12-01\/upper_arm\?side=left$/);

  await expect(latest.getByRole('row', { name: /Upper arm \(left\)/ })).toHaveCount(0);
  await page.reload();
  await page.getByRole('tab', { name: 'Measurements' }).click();
  await expect(latest.getByRole('row', { name: /Upper arm \(right\).*14\.5 in 2026-12-01/ })).toBeVisible();
  await expect(latest.getByRole('row', { name: /Upper arm \(left\)/ })).toHaveCount(0);
});

test('records body fat by method, filters its chart by method, and deletes one method (#2072)', async ({ page }) => {
  await page.goto('/history');
  await page.getByRole('tab', { name: 'Measurements' }).click();
  const form = page.getByRole('form', { name: 'Record measurements' });

  for (const [date, value, method] of [
    ['2026-11-01', '20', 'DEXA (dual-energy X-ray absorptiometry)'],
    ['2026-11-15', '24', 'Calipers (skinfold)'],
  ] as const) {
    await form.getByLabel('Measurement date').fill(date);
    await form.getByRole('spinbutton', { name: 'Body fat (%)' }).fill(value);
    await form.getByRole('combobox', { name: 'Method' }).selectOption({ label: method });
    const put = page.waitForRequest((req) => req.method() === 'PUT' && req.url().endsWith(`/measurements/${date}`));
    await form.getByRole('button', { name: 'Save measurements' }).click();
    expect((await put).postDataJSON().values).toContainEqual(expect.objectContaining({ kind: 'body_fat', method: expect.any(String) }));
    await expect(form.getByText(`Saved 1 measurement for ${date}:`)).toBeVisible();
  }

  await page.reload();
  await page.getByRole('tab', { name: 'Measurements' }).click();
  const latest = page.getByRole('table', { name: 'Latest measurements' });
  await expect(latest.getByRole('row', { name: /Body fat: Calipers \(skinfold\).*24 %/ })).toBeVisible();
  await expect(latest.getByRole('row', { name: /Body fat: DEXA .*20 %/ })).toBeVisible();

  await page.getByRole('combobox', { name: 'Chart' }).selectOption({ label: 'Body fat' });
  const filter = page.getByRole('combobox', { name: 'Body-fat method' });
  await expect(filter).toHaveValue('calipers');
  await filter.selectOption({ label: 'DEXA (dual-energy X-ray absorptiometry)' });
  await expect(page.getByRole('table', { name: 'Body fat, DEXA (dual-energy X-ray absorptiometry) by date, newest first' })).toBeVisible();

  await latest.getByRole('button', { name: 'Delete Body fat: Calipers (skinfold) of 2026-11-15' }).click();
  const del = page.waitForRequest((req) => req.method() === 'DELETE');
  await page.getByRole('button', { name: 'Confirm delete: Body fat: Calipers (skinfold) of 2026-11-15' }).click();
  expect((await del).url()).toMatch(/\/measurements\/2026-11-15\/body_fat\?side=none&method=calipers$/);
  await page.reload();
  await page.getByRole('tab', { name: 'Measurements' }).click();
  await expect(latest.getByRole('row', { name: /Calipers/ })).toHaveCount(0);
  await expect(latest.getByRole('row', { name: /Body fat: DEXA .*20 %/ })).toBeVisible();
});

test('deletes an older value by date, and the newer one stays (#2167)', async ({ page }) => {
  await page.goto('/history');
  await page.getByRole('tab', { name: 'Measurements' }).click();
  const form = page.getByRole('form', { name: 'Record measurements' });
  for (const [date, value] of [['2026-11-01', '60'], ['2026-12-01', '41']] as const) {
    await form.getByLabel('Measurement date').fill(date);
    await form.getByRole('spinbutton', { name: 'Chest (in)' }).fill(value);
    await form.getByRole('button', { name: 'Save measurements' }).click();
    await expect(form.getByText(`Saved 1 measurement for ${date}:`)).toBeVisible();
  }
  await page.getByRole('combobox', { name: 'Chart' }).selectOption('Chest');
  const byDate = page.getByRole('table', { name: 'Chest by date, newest first' });
  await byDate.getByRole('button', { name: 'Delete Chest of 2026-11-01' }).click();
  await byDate.getByRole('button', { name: 'Confirm delete: Chest of 2026-11-01' }).click();
  await expect(page.getByText('Deleted Chest of 2026-11-01.')).toBeInViewport();

  await page.reload();
  await page.getByRole('tab', { name: 'Measurements' }).click();
  await page.getByRole('combobox', { name: 'Chart' }).selectOption('Chest');
  await expect(byDate.getByRole('row', { name: /2026-12-01 41 in/ })).toBeVisible();
  await expect(byDate.getByRole('row', { name: /2026-11-01/ })).toHaveCount(0);
});

test('a measurement already recorded is reached in two taps from the form link (#2988)', async ({ page, request }) => {
  const putChest = await request.put(`${MOCK_API}/v1/measurements/2026-11-01`, {
    data: {
      values: [
        { kind: 'chest', side: 'none', value: 40, unit: 'in' },
        { kind: 'calf', side: 'none', value: 15, unit: 'in' },
      ],
    },
  });
  expect(putChest.ok()).toBe(true);
  // The phone first: there the old form put Calf, the 17th field, well below the form's top.
  for (const viewport of [{ width: 375, height: 812 }, { width: 1280, height: 800 }]) {
    await page.setViewportSize(viewport);
    await page.goto('/history?tab=measurements');
    const form = page.getByRole('form', { name: 'Record measurements' });
    // Tap 1: to the form. Tap 2: Chest, already on screen, first after the date.
    await page.getByRole('link', { name: 'record new measurements' }).click();
    const chest = form.getByRole('spinbutton', { name: 'Chest (in)' });
    await expect(chest).toBeInViewport();
    // Calf, the 17th field of the full form, is on screen beside it.
    await expect(form.getByRole('spinbutton', { name: 'Calf (in)' })).toBeInViewport();
    await chest.click();
    await chest.fill('41');
    await form.getByRole('button', { name: 'Save measurements' }).click();
    await expect(form.getByText('Saved 1 measurement for')).toBeVisible();
    await expect(form.getByRole('group', { name: 'Measurements you record' }).getByRole('spinbutton', { name: 'Chest (in)' })).toBeVisible();
  }
});

test('"Show flat widths" is at least 24 px tall on a phone (#2168)', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto('/history');
  await page.getByRole('tab', { name: 'Measurements' }).click();
  const form = page.getByRole('form', { name: 'Record measurements' });
  await form.getByRole('spinbutton', { name: 'Chest (in)' }).fill('41');
  await form.getByRole('button', { name: 'Save measurements' }).click();
  const toggle = page.locator('label', { has: page.getByRole('checkbox', { name: 'Show flat widths' }) });
  expect(await toggle.evaluate((el) => el.getBoundingClientRect().height)).toBeGreaterThanOrEqual(24);
});

test('a hint in the Latest table is not cut off on a phone (#2167)', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto('/history');
  await page.getByRole('tab', { name: 'Measurements' }).click();
  const form = page.getByRole('form', { name: 'Record measurements' });
  await form.getByRole('spinbutton', { name: 'Chest (in)' }).fill('41');
  await form.getByRole('button', { name: 'Save measurements' }).click();
  await page.getByRole('table', { name: 'Latest measurements' }).getByRole('button', { name: 'How to measure Chest' }).focus();
  const tip = page.getByRole('tooltip');
  await expect(tip).toBeVisible();
  // Each corner is the hint itself, not what lies past the edge of a box that cut it off.
  const cutOff = await tip.evaluate((el) => {
    el.scrollIntoView({ block: 'center' });
    const { left, right, top, bottom } = el.getBoundingClientRect();
    const corners = [[left, top], [right, top], [left, bottom], [right, bottom]] as const;
    return corners.filter(([x, y]) => {
      const at = document.elementFromPoint(x + (x === left ? 6 : -6), y + (y === top ? 6 : -6));
      return at !== el;
    });
  });
  expect(cutOff).toEqual([]);
});

for (const [name, viewport] of [
  ['a phone', { width: 375, height: 812 }],
  ['a desktop', { width: 1280, height: 800 }],
] as const) {
  test(`every "How to measure" hint opens within the screen on ${name} (#2303)`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.goto('/history');
    await page.getByRole('tab', { name: 'Measurements' }).click();
    const buttons = page.getByRole('button', { name: /^How to measure / });
    await expect(page.getByRole('button', { name: 'How to measure Natural waist' })).toBeVisible();
    const offScreen: string[] = [];
    let besideButton = 0;
    const count = await buttons.count();
    for (let i = 0; i < count; i++) {
      const button = buttons.nth(i);
      await button.focus();
      const tip = page.getByRole('tooltip');
      await expect(tip).toBeVisible();
      const box = await tip.evaluate((el) => {
        const { left, right } = el.getBoundingClientRect();
        return { left, right, buttonLeft: el.previousElementSibling?.getBoundingClientRect().left ?? NaN, screen: window.innerWidth };
      });
      if (box.left < 0 || box.right > box.screen) offScreen.push(`${await button.getAttribute('aria-label')}: ${box.left} to ${box.right}`);
      if (Math.abs(box.left - box.buttonLeft) < 1) besideButton++;
      await page.keyboard.press('Escape');
      await expect(tip).toBeHidden();
    }
    expect(count).toBeGreaterThan(10);
    expect(offScreen).toEqual([]);
    // With room to spare, no hint leaves its button.
    if (viewport.width > 1000) expect(besideButton).toBe(count);
  });

  // The chart and latest values come before the long record form, and a save says what it saved
  // where the lifter pressed Save (#2938).
  test(`the chart comes before the record form, and a save names its values in view, on ${name} (#2938)`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.goto('/history');
    await page.getByRole('tab', { name: 'Measurements' }).click();
    const form = page.getByRole('form', { name: 'Record measurements' });
    for (const [date, value] of [['2026-11-01', '41'], ['2026-12-01', '40.5']] as const) {
      await form.getByLabel('Measurement date').fill(date);
      await form.getByRole('spinbutton', { name: 'Chest (in)' }).fill(value);
      await form.getByRole('button', { name: 'Save measurements' }).click();
      const saved = form.getByText(`Saved 1 measurement for ${date}: Chest ${value} in.`);
      await expect(saved).toBeInViewport();
    }
    await form.getByRole('link', { name: 'See your latest values' }).click();
    await expect(page.getByRole('heading', { name: 'Latest' })).toBeInViewport();

    await page.reload();
    await page.getByRole('tab', { name: 'Measurements' }).click();
    const chart = page.getByRole('img', { name: /^Chest over time/ });
    await expect(chart).toBeVisible();
    const chartTop = (await chart.boundingBox())?.y ?? Infinity;
    const formTop = (await form.boundingBox())?.y ?? -Infinity;
    expect(chartTop).toBeLessThan(formTop);
    // The link lands on the chart's picker, with the whole chart on screen.
    await page.getByRole('link', { name: 'measurement chart' }).click();
    await expect(chart).toBeInViewport({ ratio: 1 });
    await page.getByRole('link', { name: 'record new measurements' }).click();
    await expect(form.getByRole('heading', { name: 'Record measurements' })).toBeFocused();

    // Enter in a field near the form's top saves, and Save and its message stay on screen (#2938).
    await form.getByLabel('Measurement date').fill('2026-12-20');
    await form.getByRole('spinbutton', { name: 'Chest (in)' }).fill('40');
    await form.getByRole('spinbutton', { name: 'Chest (in)' }).press('Enter');
    await expect(form.getByText('Saved 1 measurement for 2026-12-20: Chest 40 in.')).toBeInViewport();
    await expect(form.getByRole('button', { name: 'Save measurements' })).toBeInViewport();
  });
}

test('the weigh-in and measurement lists fit a 320 px phone (#2966)', async ({ page, request }) => {
  for (const [date, weight] of [['2026-12-01', 182.4], ['2026-12-09', 181]] as const) {
    expect((await request.put(`${MOCK_API}/v1/body-weight/${date}`, { data: { weight, unit: 'lbs' } })).ok()).toBe(true);
  }
  for (const [date, chest] of [['2026-11-01', 41.5], ['2026-12-01', 40.5]] as const) {
    const values = [
      { kind: 'chest', side: 'none', value: chest, unit: 'in' },
      { kind: 'upper_arm', side: 'left', value: 15.1, unit: 'in' },
      { kind: 'upper_arm', side: 'right', value: 14.9, unit: 'in' },
    ];
    expect((await request.put(`${MOCK_API}/v1/measurements/${date}`, { data: { values } })).ok()).toBe(true);
  }
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto('/history');
  await page.getByRole('tab', { name: 'Measurements' }).click();

  // Edit and Delete never touch, whether side by side or stacked.
  const edit = await page.getByRole('button', { name: 'Edit weigh-in of 2026-12-09' }).boundingBox();
  const del = await page.getByRole('button', { name: 'Delete weigh-in of 2026-12-09' }).boundingBox();
  if (!edit || !del) throw new Error('weigh-in buttons not laid out');
  const gap = Math.max(del.y - (edit.y + edit.height), del.x - (edit.x + edit.width));
  expect(gap).toBeGreaterThanOrEqual(8);

  // Each table fits its column, so no button hangs past the edge, the weigh-in rows in edit and
  // confirm modes included.
  const overhang = (name: string) =>
    page
      .getByRole('table', { name })
      .evaluate((t) => t.getBoundingClientRect().right - (t.parentElement ?? t).getBoundingClientRect().right);
  const weighIns = 'Weigh-ins, newest first';
  expect(await overhang(weighIns)).toBeLessThanOrEqual(0.5);
  await page.getByRole('button', { name: 'Edit weigh-in of 2026-12-09' }).click();
  expect(await overhang(weighIns)).toBeLessThanOrEqual(0.5);
  await page.getByRole('table', { name: weighIns }).getByRole('button', { name: 'Cancel' }).click();
  await page.getByRole('button', { name: 'Delete weigh-in of 2026-12-09' }).click();
  expect(await overhang(weighIns)).toBeLessThanOrEqual(0.5);
  await page.getByRole('button', { name: 'Keep the weigh-in of 2026-12-09' }).click();

  const latest = page.getByRole('table', { name: 'Latest measurements' });
  await expect(latest.getByRole('row', { name: /Chest.*40\.5 in 2026-12-01/ })).toBeVisible();
  expect(await overhang('Latest measurements')).toBeLessThanOrEqual(0.5);

  // Every date in the weigh-in, Latest and by-date tables is one line.
  await page.getByLabel('Chart').selectOption({ label: 'Chest' });
  await expect(page.getByRole('table', { name: 'Chest by date, newest first' })).toBeVisible();
  const dates = await page.locator('td').evaluateAll((cells) =>
    cells.flatMap((cell) => {
      const walker = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
      const lines: number[] = [];
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        if (!/^\d{4}-\d\d-\d\d$/.test(n.textContent ?? '')) continue;
        const range = document.createRange();
        range.selectNodeContents(n);
        lines.push(range.getClientRects().length);
      }
      return lines;
    }),
  );
  expect(dates.length).toBeGreaterThanOrEqual(6);
  expect(dates.filter((lines) => lines > 1)).toEqual([]);

  // A limb's by-date table, with a Left and a Right column, fits too.
  await page.getByLabel('Chart').selectOption({ label: 'Upper arm' });
  await expect(page.getByRole('table', { name: 'Upper arm by date, newest first' })).toBeVisible();
  expect(await overhang('Upper arm by date, newest first')).toBeLessThanOrEqual(0.5);
});

test('a phone reads any date from the charts by tapping them or stepping (#2991)', async ({ page, request }) => {
  for (const [date, weight] of [['2026-12-01', 182.4], ['2026-12-05', 181.6], ['2026-12-09', 181]] as const) {
    expect((await request.put(`${MOCK_API}/v1/body-weight/${date}`, { data: { weight, unit: 'lbs' } })).ok()).toBe(true);
  }
  for (const [date, left, right] of [['2026-11-01', 14.5, 14.2], ['2026-11-15', 14.8, 14.7], ['2026-12-01', 15, 15]] as const) {
    const values = [
      { kind: 'upper_arm', side: 'left', value: left, unit: 'in' },
      { kind: 'upper_arm', side: 'right', value: right, unit: 'in' },
    ];
    expect((await request.put(`${MOCK_API}/v1/measurements/${date}`, { data: { values } })).ok()).toBe(true);
  }
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto('/history?tab=measurements');

  // Body weight: the newest first, then a tap near the middle point picks it.
  const weightChart = page.getByRole('img', { name: /^Body weight from/ });
  await expect(page.getByText('2026-12-09: 181 lbs')).toBeVisible();
  const box = await weightChart.boundingBox();
  if (!box) throw new Error('no weight chart');
  // A tap (a click here: the test context has no touch) off the point, 24 px left of it.
  await weightChart.click({ position: { x: box.width / 2 - 12, y: box.height - 30 } });
  await expect(page.getByText('2026-12-05: 181.6 lbs')).toBeVisible();

  // Upper arm: both sides on the readout, and Earlier date steps back by keyboard.
  const chartSection = page.locator('div').filter({ has: page.getByRole('combobox', { name: 'Chart' }) }).last();
  await expect(chartSection.getByText('2026-12-01: Left 15 in, Right 15 in')).toBeVisible();
  const earlier = chartSection.getByRole('button', { name: 'Earlier date' });
  await earlier.focus();
  await page.keyboard.press('Enter');
  const readout = chartSection.getByText('2026-11-15: Left 14.8 in, Right 14.7 in');
  await expect(readout).toBeVisible();
  await expect(readout).toHaveAttribute('aria-live', 'polite');
  await expect(earlier).toBeFocused();
});
