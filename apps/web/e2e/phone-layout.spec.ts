import { clickOnceHydrated, expect, openTimerSheet, test, type Locator, type Page } from './fixtures';

// Mock API base: 127.0.0.1, not localhost (#741); the per-run port comes from playwright.config.ts (#746).
const MOCK_API = process.env.PLAYWRIGHT_MOCK_API_URL ?? 'http://127.0.0.1:3004';

// The phone-width layout problems of #1872, at the width they were found.
test.use({ viewport: { width: 375, height: 812 } });

type Box = { x: number; y: number; width: number; height: number };

/**
 * One rectangle around each element's rendered text, which can be wider than its own box. One
 * each, because the two lines of a wrapped label overlap each other by a pixel or two.
 */
function textBoxes(locator: Locator): Promise<Box[]> {
  return locator.evaluateAll((elements) =>
    elements.map((element) => {
      const range = document.createRange();
      range.selectNodeContents(element);
      const { x, y, width, height } = range.getBoundingClientRect();
      return { x, y, width, height };
    }),
  );
}

const overlaps = (a: Box, b: Box) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

const pageWidth = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth);

test('History keeps its tabs on screen and marks the link in its intro', async ({ page }) => {
  await page.goto('/history');
  // The compliance section sits above the tabs (#3466), so bring them up the page first. This
  // scrolls the page, not the tab strip, so a tab cut off at the side still fails.
  await page.getByRole('tablist').evaluate((t) => t.scrollIntoView({ block: 'center', inline: 'nearest' }));
  await expect(page.getByRole('tab', { name: 'Measurements' })).toBeInViewport({ ratio: 1 });
  expect(await pageWidth(page)).toBe(375);
  // The Measurements form, with a limb split into sides, fits too (#1866).
  // The first click after the load can land before hydration and be lost (#3069).
  const otherSide = page.getByRole('button', { name: 'Upper arm: add other side', exact: true });
  await clickOnceHydrated(page.getByRole('tab', { name: 'Measurements' }), otherSide);
  await otherSide.click();
  await expect(page.getByRole('spinbutton', { name: 'Upper arm, right (in)', exact: true })).toBeVisible();
  expect(await pageWidth(page)).toBe(375);
  await page.getByRole('tab', { name: 'Lift History' }).click();
  await expect(page.getByRole('link', { name: 'Record a non-cycle workout' })).toHaveCSS(
    'text-decoration-line',
    'underline',
  );
});

test('a lift on the details page keeps its training max on one line (#2486)', async ({ page }) => {
  await page.goto('/macrocycle/1/workout/1/detail', { timeout: 90_000 });
  const max = page.getByText(/Training max: \d/).first();
  await expect(max).toBeVisible();
  const [box] = await textBoxes(max);
  expect(box?.height).toBeLessThan(24);
  expect(await pageWidth(page)).toBe(375);
});

for (const size of [{ width: 1280, height: 800 }, { width: 375, height: 812 }]) {
  test(`the timer sheet centres its dial over the lift’s name at ${size.width} px (#2493)`, async ({ page }) => {
    await page.setViewportSize(size);
    await openTimerSheet(page, undefined, { timeout: 90_000 });
    const live = page.getByRole('tabpanel', { name: 'Timer' });
    const name = live.locator('p', { hasText: /^Squat$/ });
    const dial = live.locator('div').filter({ has: page.locator(':scope > svg') });
    const centre = async (locator: Locator) => {
      const box = await locator.boundingBox();
      if (box === null) throw new Error('not on screen');
      return box.x + box.width / 2;
    };
    await expect(name).toBeVisible();
    expect(Math.abs((await centre(dial)) - (await centre(name)))).toBeLessThanOrEqual(1);
  });
}

// 24px is the smallest target size (WCAG 2.2, 2.5.8).
test('the workout page’s standalone controls and the timer sheet’s Back are at least 24px tall (#2143)', async ({ page }) => {
  const height = async (role: 'link' | 'button', name: string | RegExp) =>
    (await page.getByRole(role, { name }).boundingBox())?.height;

  await page.goto('/macrocycle/1/workout/1/detail');
  await expect(page.getByRole('button', { name: 'Timer settings' })).toBeVisible();
  expect(await height('button', 'Timer settings')).toBeGreaterThanOrEqual(24);
  expect(await height('link', /Back to macrocycle/)).toBeGreaterThanOrEqual(24);

  // The sheet replaced the timer page and its link back (#3067).
  await page.goto('/macrocycle/1/workout/1?timer=settings');
  await expect(page.getByRole('button', { name: /Back to workout/ })).toBeVisible();
  expect(await height('button', /Back to workout/)).toBeGreaterThanOrEqual(24);
});

test('the header is one row while a long page scrolls, and Menu reaches every destination (#2191)', async ({
  page,
}) => {
  // Nine page loads share this budget. Alone the test takes about 3 s, but with ten parallel
  // workers on one `next dev` every run passed 30 s partway through the Menu, and the slowest
  // passing run took 78 s (#2888).
  test.setTimeout(180_000);
  // A workout: long enough to scroll, and it puts Rep max in the header.
  await page.goto('/macrocycle/1/workout/1', { timeout: 90_000 });
  const header = page.locator('header').filter({ has: page.getByRole('navigation', { name: 'Primary' }) });
  const menu = page.getByRole('button', { name: 'Menu' });
  const repMax = page.getByRole('button', { name: 'Rep max calculator' });
  await expect(repMax).toBeVisible();

  await page.mouse.wheel(0, 1500);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(500);
  const box = await header.boundingBox();
  expect(box?.y).toBe(0);
  // One row: 12px padding either side of a 44px button, and a 1px border.
  expect(box?.height).toBeLessThanOrEqual(70);
  // The brand, Menu and Rep max share the row, and the links are hidden until Menu opens it.
  const brand = await page.getByRole('link', { name: 'Lifting Logbook' }).boundingBox();
  for (const control of [menu, repMax]) {
    const controlBox = await control.boundingBox();
    expect(Math.abs((controlBox?.y ?? 0) + (controlBox?.height ?? 0) / 2 - ((brand?.y ?? 0) + (brand?.height ?? 0) / 2))).toBeLessThanOrEqual(2);
    // Clear of the signed-in avatar, which floats from 16px in at the right edge
    // (SignedInUserButton). It isn't rendered under dev auth, so its space is asserted.
    expect((controlBox?.x ?? 0) + (controlBox?.width ?? 0)).toBeLessThanOrEqual(375 - 16 - 28);
  }
  await expect(page.getByRole('link', { name: 'History' })).toBeHidden();
  await expect(menu).toHaveAttribute('aria-expanded', 'false');

  // Each destination: one menu open, one tap.
  const destinations: Array<[string, RegExp]> = [
    ['History', /\/history$/],
    ['Physique', /\/physique$/],
    ['Programs', /\/programs$/],
    ['Calendar', /\/calendar$/],
    ['Supplements', /\/supplements$/],
    ['Glossary', /\/glossary$/],
    ['Settings', /\/settings$/],
    ['+ Workout', /\/non-cycle\/new$/],
  ];
  for (const [name, url] of destinations) {
    await menu.click();
    await expect(menu).toHaveAttribute('aria-expanded', 'true');
    await page.getByRole('navigation', { name: 'Primary' }).getByRole('link', { name, exact: true }).click();
    await expect(page).toHaveURL(url, { timeout: 30_000 });
    await expect(menu).toHaveAttribute('aria-expanded', 'false');
  }
});

// Its own test: the one above is near its time limit with eight destinations (#2868).
test('Menu leads with Dashboard, which goes to the current macrocycle (#2868)', async ({ page }) => {
  await page.goto('/history');
  const menu = page.getByRole('button', { name: 'Menu' });
  const nav = page.getByRole('navigation', { name: 'Primary' });
  // The first click after the load can land before hydration and be lost, leaving the menu shut
  // (#3069). Once it opens, the helper stops, so it isn't toggled shut again.
  await clickOnceHydrated(menu, nav.getByRole('link', { name: 'Dashboard', exact: true }));
  await expect(nav.getByRole('link').first()).toHaveText('Dashboard');
  await nav.getByRole('link', { name: 'Dashboard', exact: true }).click();
  await expect(page).toHaveURL(/\/macrocycle\/1$/, { timeout: 30_000 });
  await expect(menu).toHaveAttribute('aria-expanded', 'false');
});

// spec: requirement-262
test('the closed header names the section, and stays one row high (#2927)', async ({ page }) => {
  test.setTimeout(120_000);
  const header = page.locator('header').filter({ has: page.getByRole('navigation', { name: 'Primary' }) });
  for (const [path, section] of [
    ['/history', 'History'],
    ['/programs', 'Programs'],
  ] as const) {
    await page.goto(path, { timeout: 90_000 });
    const menu = page.getByRole('button', { name: `Menu, ${section}`, exact: true });
    await expect(menu).toHaveAttribute('aria-expanded', 'false');
    await expect(menu).toHaveText(section);
    await expect(menu).toBeVisible();
    // One row, as before #2927: 12px padding either side of a 44px button, and a 1px border.
    expect((await header.boundingBox())?.height).toBeLessThanOrEqual(70);
    expect(await pageWidth(page)).toBe(375);
  }
});

test('at 320px the brand gives way, so the header controls stay clear of the avatar (#2191)', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto('/macrocycle/1/workout/1', { timeout: 90_000 });
  const repMax = page.getByRole('button', { name: 'Rep max calculator' });
  await expect(repMax).toBeVisible();
  for (const control of [page.getByRole('button', { name: 'Menu' }), repMax]) {
    const box = await control.boundingBox();
    // The avatar floats from 16px in at the right edge and is 28px wide (SignedInUserButton).
    expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(320 - 16 - 28);
  }
  expect(await pageWidth(page)).toBe(320);
});

test('the calendar’s month names and Today label do not collide', async ({ page }) => {
  // A day whose window holds a January, the one month labelled with its year.
  await page.clock.setFixedTime(new Date('2026-12-08T12:00:00'));
  await page.goto('/calendar');
  const today = page.getByText('Today', { exact: true }).first();
  await expect(today).toBeVisible();
  const months = page.getByText(/^(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)( ’\d\d)?$/);
  await expect(months.filter({ hasText: 'Jan ’27' })).toBeVisible();
  const boxes = [...(await textBoxes(months)), ...(await textBoxes(today))];
  const collisions = boxes.flatMap((a, i) => boxes.slice(i + 1).filter((b) => overlaps(a, b)));
  expect(collisions).toEqual([]);
});

test('Settings lines its side margins up with the header', async ({ page }) => {
  await page.goto('/settings');
  const brand = await page.getByRole('link', { name: 'Lifting Logbook' }).boundingBox();
  const heading = await page.getByRole('heading', { level: 1, name: 'Settings' }).boundingBox();
  const card = await page.getByRole('link', { name: /^Training Maxes View/ }).boundingBox();
  expect(brand?.x).toBe(16);
  expect(heading?.x).toBe(16);
  expect((card?.x ?? 0) + (card?.width ?? 0)).toBe(375 - 16);
});

test('Supplements puts the add button below the Pending toggle', async ({ page }) => {
  await page.goto('/supplements');
  const toggle = await page.getByRole('button', { name: /Pending · / }).boundingBox();
  const add = await page.getByRole('button', { name: '+ Add a pending item' }).boundingBox();
  expect(add?.y).toBeGreaterThanOrEqual((toggle?.y ?? Infinity) + (toggle?.height ?? 0));
});

test('Programs says what a program is before it describes focus work', async ({ page }) => {
  await page.goto('/programs');
  await expect(page.getByText('A program sets your lifts, sets and reps.')).toBeVisible();
});

test('the add-supplement dialog fits the screen without scrolling sideways', async ({ page }) => {
  await page.goto('/supplements');
  const dialog = page.getByRole('dialog');
  // The first click after the load can land before hydration and be lost (#3069).
  await clickOnceHydrated(page.getByRole('button', { name: '+ Add a pending item' }), dialog);
  // A link row and a second dose row are the widest the form gets.
  await dialog.getByRole('button', { name: '+ Add link' }).click();
  await dialog.getByRole('button', { name: '+ Add another time' }).click();
  const { scrollWidth, clientWidth } = await dialog.evaluate((d) => ({
    scrollWidth: d.scrollWidth,
    clientWidth: d.clientWidth,
  }));
  expect(scrollWidth).toBeLessThanOrEqual(clientWidth);
});

test('History keeps the lift on screen when the table is scrolled to its end', async ({ page }) => {
  await page.goto('/history');
  const table = page.getByRole('table');
  // Below the compliance section (#3466): bring the table up the page, then scroll it sideways.
  await table.evaluate((t) => t.scrollIntoView({ block: 'center', inline: 'nearest' }));
  await table.evaluate((t) => t.parentElement?.scrollTo({ left: t.scrollWidth }));
  await expect(table.getByRole('columnheader', { name: 'Lift' })).toBeInViewport({ ratio: 1 });
});

test('Training Max History keeps each date on one line', async ({ page }) => {
  await page.goto('/settings/training-maxes');
  const history = page.locator('section', { has: page.getByRole('heading', { name: 'Training Max History' }) });
  const dates = history.getByRole('cell', { name: /^\d{4}-\d{2}-\d{2}$/ });
  await expect(dates.first()).toBeVisible();
  // One line of text is under twice the font size tall; two lines are well over it (#1889).
  const heights = await dates.evaluateAll((cells) =>
    cells.map((cell) => {
      const range = document.createRange();
      range.selectNodeContents(cell);
      return range.getBoundingClientRect().height / parseFloat(getComputedStyle(cell).fontSize);
    }),
  );
  expect(heights.length).toBeGreaterThan(0);
  for (const ratio of heights) expect(ratio).toBeLessThan(2);
  // The wider table scrolls inside its own box; the page itself stays within the phone (#1888).
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
});

// #2507: Manage Lifts was 353 px wide at 320, with each row's Remove past the edge. A complex
// with a long name is planned in the workout, so one row holds a name that can't share its line.
test('Manage Lifts fits a 320 px screen with every button on it (#2507)', async ({ page, request }) => {
  // The complex is added to the shared mock, so put the mock back for the tests after this one.
  try {
    await page.setViewportSize({ width: 320, height: 812 });
    const created = await request.post(`${MOCK_API}/v1/lifts/complexes`, {
      data: {
        name: 'Morning Barbell Complex With a Rather Long Name',
        components: [
          { lift: 'deadlift', reps: 1 },
          { lift: 'Squat', reps: 2 },
        ],
      },
    });
    expect(created.ok()).toBe(true);
    const { id } = await created.json();
    const added = await request.post(`${MOCK_API}/v1/programs/5-3-1/macrocycles/1/workouts/1/lift-overrides`, {
      data: { action: 'add', lift: `complex:${id}` },
    });
    expect(added.ok()).toBe(true);

    await page.goto('/macrocycle/1/workout/1/detail/manage-lifts', { timeout: 90_000 });
    await expect(page.getByText('Morning Barbell Complex With a Rather Long Name')).toBeVisible();
    expect(await pageWidth(page)).toBeLessThanOrEqual(320);
    // The long name wraps, but its "not started" badge stays on one line.
    const badge = page.getByRole('listitem').filter({ hasText: 'Morning Barbell' }).getByText('not started', { exact: true });
    const badgeBox = await badge.boundingBox();
    expect(badgeBox!.height).toBeLessThan(24);

    const buttons = page.getByRole('listitem').getByRole('link', { name: /^(Edit|Replace) / }).or(
      page.getByRole('listitem').getByRole('button', { name: /^Remove / }),
    );
    const count = await buttons.count();
    // Each planned lift has Edit, Replace and Remove; the complex has no Edit.
    expect(count).toBeGreaterThan(3);
    for (let i = 0; i < count; i += 1) {
      const box = await buttons.nth(i).boundingBox();
      expect(box).not.toBeNull();
      expect(box!.x).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width).toBeLessThanOrEqual(320);
      expect(box!.height).toBeGreaterThanOrEqual(24);
    }
  } finally {
    await request.get(`${MOCK_API}/__reset`);
  }
});

// Pages that scrolled sideways at this width (#1888).
for (const path of ['/settings/progression', '/macrocycle/1/program']) {
  test(`${path} fits the screen without scrolling sideways`, async ({ page }) => {
    await page.goto(path);
    await expect(page.getByRole('heading').first()).toBeVisible();
    expect(await pageWidth(page)).toBeLessThanOrEqual(375);
  });
}

// Controls a tester measured under 24 px at this width (#2282): each is now 24 by 24 at least.
test('help links, back links and Remove dose are at least 24px in both directions (#2282)', async ({ page }) => {
  const expectTappable = async (locator: Locator, what: string) => {
    await expect(locator).toBeVisible();
    const box = await locator.boundingBox();
    if (box === null) throw new Error(`${what} is not rendered`);
    expect(box.width, `${what} width`).toBeGreaterThanOrEqual(24);
    expect(box.height, `${what} height`).toBeGreaterThanOrEqual(24);
  };
  const glossary = page.getByRole('link', { name: /^What does “.+” mean\?$/ }).first();

  await page.goto('/settings/training-maxes');
  await expectTappable(glossary, 'Training Maxes help link');

  await page.goto('/macrocycle/1/program', { timeout: 90_000 });
  await expectTappable(page.getByRole('link', { name: '← Back to macrocycle' }), 'Back to macrocycle');
  await expectTappable(glossary, 'program page help link');
  await expectTappable(page.getByRole('link', { name: /^(Set up focus work|Edit focus blocks)$/ }), 'focus work link');

  // The plan page shares the program page's back-link rule.
  await page.goto('/macrocycle/1/plan', { timeout: 90_000 });
  await expectTappable(page.getByRole('link', { name: '← Back to macrocycle' }), 'plan page Back to macrocycle');

  await page.goto('/macrocycle/1/workout/1/detail/manage-lifts/edit/Squat', { timeout: 90_000 });
  await expectTappable(page.getByRole('link', { name: /^← Back to / }), 'Back to Manage Lifts');

  await page.goto('/macrocycle/1/workout/1/detail/manage-lifts/pick?action=add', { timeout: 90_000 });
  await expectTappable(page.getByRole('link', { name: '← Back to Manage Lifts' }), 'pick page Back to Manage Lifts');

  await page.goto('/history');
  await expectTappable(page.getByRole('link', { name: 'Record a non-cycle workout' }), 'Record a non-cycle workout');

  await page.goto('/supplements');
  // The first click after the load can land before hydration and be lost (#3069).
  await clickOnceHydrated(page.getByRole('button', { name: '+ Add a pending item' }), page.getByRole('dialog'));
  await page.getByRole('dialog').getByRole('button', { name: '+ Add another time' }).click();
  await expectTappable(page.getByRole('button', { name: 'Remove dose 1' }), 'Remove dose');
});

// The editor's week rows were a 695 px table scrolling inside a 277 px box (#2682). On a phone
// each row wraps its labelled fields instead.
test('the program editor shows every field of a week row without scrolling sideways (#2682)', async ({ page }) => {
  await page.goto('/programs?clone=531', { timeout: 90_000 });
  const sets = page.getByLabel(/Week 1 sets$/).first();
  await expect(sets).toBeVisible();
  // The first lift's Week 1 row, by the name its fields share ("Back Squat #1 Day 1 Week 1 …").
  const prefix = (await sets.getAttribute('aria-label'))?.replace(/ sets$/, '') ?? '';
  for (const field of ['increment', 'warmup percents', 'load percent', 'back-off percent', 'holds max', 'last set']) {
    const box = await page.getByLabel(`${prefix} ${field}`, { exact: true }).boundingBox();
    if (box === null) throw new Error(`${field} is not rendered`);
    expect(box.x, field).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width, field).toBeLessThanOrEqual(375);
  }
  // The box the table scrolls in.
  const { scrollWidth, clientWidth } = await sets.evaluate((input) => {
    const box = input.closest('table')?.parentElement;
    return { scrollWidth: box?.scrollWidth ?? Infinity, clientWidth: box?.clientWidth ?? 0 };
  });
  expect(scrollWidth).toBeLessThanOrEqual(clientWidth);
  expect(await pageWidth(page)).toBeLessThanOrEqual(375);
});

// "Sets per week" followed a block with no bottom margin and sat flush against it (#2682).
test('the macrocycle program page spaces every section heading alike (#2682)', async ({ page }) => {
  await page.goto('/macrocycle/1/program');
  await expect(page.getByRole('heading', { level: 2, name: 'Sets per week' })).toBeVisible();
  const gaps = await page.locator('main h2[class*="sectionLabel"]').evaluateAll((headings) =>
    headings.map((h) => {
      const before = h.previousElementSibling;
      if (!before) return null;
      return Math.round(h.getBoundingClientRect().top - before.getBoundingClientRect().bottom);
    }),
  );
  const measured = gaps.filter((gap): gap is number => gap !== null);
  expect(measured.length).toBeGreaterThanOrEqual(2);
  expect(new Set(measured).size).toBe(1);
  expect(measured[0]).toBeGreaterThanOrEqual(16);
});

// Focus work's two pages, with their controls open (#2235).
test('/programs/focus fits the screen with a block open', async ({ page, request }) => {
  await request.get(`${MOCK_API}/__reset?withFocusBlocks=true`);
  await page.goto('/programs/focus');
  await page.getByRole('button', { name: /^Shoulders (Monthly|Quarterly)/, expanded: false }).click();
  await expect(page.getByRole('heading', { name: 'Lift pool' })).toBeVisible();
  expect(await pageWidth(page)).toBeLessThanOrEqual(375);
});

test('workout details with focus work fits the screen', async ({ page, request }) => {
  await request.get(`${MOCK_API}/__reset?withFocus=true`);
  await page.goto('/macrocycle/1/workout/1/detail');
  await expect(page.getByRole('region', { name: 'Focus work' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Focus guide advice' })).toBeVisible();
  expect(await pageWidth(page)).toBeLessThanOrEqual(375);
});

// The workout schedule form's radios and day checkboxes were 21px tall and ran into each other (#2361).
async function expectTappableSchedule(page: Page) {
  // On a page just loaded, a radio checked before hydration stays checked with no days shown, as
  // React never saw the change, and checking it again fires nothing (#3069). So until the days
  // show, choose No schedule and then Fixed days.
  await expect(async () => {
    await page.getByRole('radio', { name: /^No schedule/ }).check({ timeout: 1_000 });
    await page.getByRole('radio', { name: 'Fixed days' }).check({ timeout: 1_000 });
    await expect(page.getByRole('checkbox', { name: 'Mon' })).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 20_000 });
  const labelOf = async (role: 'radio' | 'checkbox', name: string | RegExp) => {
    const label = page.locator('label').filter({ has: page.getByRole(role, { name }) });
    const box = await label.boundingBox();
    if (!box) throw new Error(`no box for ${name}`);
    expect(box.height, `${name} is tall enough to tap`).toBeGreaterThanOrEqual(24);
    return box;
  };
  const modes = [
    await labelOf('radio', /^No schedule/),
    await labelOf('radio', 'Fixed days'),
    await labelOf('radio', 'Rotating weeks'),
  ];
  const days: Box[] = [];
  for (const day of ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']) {
    days.push(await labelOf('checkbox', day));
  }
  // Each mode starts below the one before it, at the same left edge.
  for (const [i, mode] of modes.entries()) {
    const before = modes[i - 1];
    if (!before) continue;
    expect(mode.x).toBe(before.x);
    expect(mode.y).toBeGreaterThanOrEqual(before.y + before.height);
  }
  const targets = [...modes, ...days];
  const collisions = targets.flatMap((a, i) => targets.slice(i + 1).filter((b) => overlaps(a, b)));
  expect(collisions).toEqual([]);
}

test('at 320px the logger fits its link to the details page, on a lift and in the overview (#2514)', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto('/macrocycle/1/workout/1');
  const link = page.getByRole('link', { name: '‹ Workout details' });
  for (const view of ['lift', 'overview']) {
    if (view === 'overview') await page.getByRole('button', { name: /^Overview/ }).click();
    await expect(link).toBeInViewport({ ratio: 1 });
    // 24px is the smallest target size (WCAG 2.2, 2.5.8).
    expect((await link.boundingBox())?.height).toBeGreaterThanOrEqual(24);
    expect(await pageWidth(page)).toBe(320);
  }
  await link.click();
  await expect(page).toHaveURL(/\/macrocycle\/1\/workout\/1\/detail$/);
});

for (const size of [
  { width: 375, height: 812 },
  { width: 320, height: 640 },
]) {
  test(`the schedule form's modes and days are separate tap targets at ${size.width}px (#2361)`, async ({ page }) => {
    await page.setViewportSize(size);
    await page.goto('/settings/schedule');
    await expectTappableSchedule(page);
    expect(await pageWidth(page)).toBeLessThanOrEqual(size.width);

    await page.goto('/macrocycle/1');
    const change = page.getByRole('button', { name: 'Change start date and training days' });
    await clickOnceHydrated(page.getByRole('button', { name: 'Start next macrocycle…' }), change);
    await change.click();
    await expectTappableSchedule(page);
    expect(await pageWidth(page)).toBeLessThanOrEqual(size.width);
  });
}

for (const path of ['/settings/units', '/settings/data']) {
  test(`${path} leaves space between its heading and text`, async ({ page }) => {
    await page.goto(path);
    const heading = page.getByRole('heading', { level: 2 }).first();
    const top = await heading.boundingBox();
    const next = await heading.locator('xpath=following-sibling::*[1]').boundingBox();
    expect((next?.y ?? 0) - ((top?.y ?? 0) + (top?.height ?? 0))).toBeGreaterThanOrEqual(8);
  });
}
