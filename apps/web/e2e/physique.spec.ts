import AxeBuilder from '@axe-core/playwright';
import { expect, test, type APIRequestContext, type Locator, type Page } from './fixtures';

// The Physique page (#2276). Host pinned to 127.0.0.1 (#741); the port is per run (#746).
const MOCK_API = process.env.PLAYWRIGHT_MOCK_API_URL ?? 'http://127.0.0.1:3004';

/** The browser's calendar day, which the pages send as `today`. */
function localDay(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// Warm both routes once: a first cold compile in Next dev on Windows can outlast a test (#698).
test.beforeAll(async ({ browser }, testInfo) => {
  test.setTimeout(180_000);
  const page = await browser.newPage({ baseURL: testInfo.project.use.baseURL });
  for (const [path, heading] of [
    ['/physique', 'Physique'],
    ['/programs/focus', 'Focus work'],
    ['/settings/physique', 'Settings'],
  ] as const) {
    await page.goto(path, { timeout: 90_000 });
    await expect(page.getByRole('heading', { name: heading, level: 1 })).toBeVisible({ timeout: 90_000 });
  }
  await page.close();
});

const findings = (page: Page) => page.getByRole('region', { name: 'Findings' });

async function axe(page: Page) {
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
  expect(results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual([]);
}

// spec: quality-13
test('the Physique page passes axe, with findings and with none', async ({ page, request }) => {
  await request.get(`${MOCK_API}/__reset?withPhysique=true`);
  await page.goto('/physique');
  await expect(findings(page).getByRole('heading', { name: /^1\. Forearm, left/ })).toBeVisible();
  await axe(page);

  await request.get(`${MOCK_API}/__reset`);
  await page.goto('/physique');
  await expect(findings(page)).toContainText('No findings');
  await axe(page);
});

test('the body map works from the keyboard, and each area’s findings are in the list and the table too', async ({ page, request }) => {
  await request.get(`${MOCK_API}/__reset?withPhysique=true`);
  await page.goto('/physique');
  const map = page.getByRole('list', { name: 'Body map areas' });
  const buttons = map.getByRole('button');
  const arm = map.getByRole('button', { name: /^Upper arm, left: 1 finding/ });
  // Tab from the map's heading, in the browser's own focus order: the drawn figures take no
  // focus, so the first Tab lands on the first area button, and six more on the left upper arm.
  await page.getByRole('heading', { name: 'Body map', level: 2 }).click();
  await page.keyboard.press('Tab');
  await expect(buttons.first()).toBeFocused();
  for (let i = 0; i < 6; i += 1) await page.keyboard.press('Tab');
  await expect(arm).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(arm).toHaveAttribute('aria-pressed', 'true');
  const link = page.getByRole('link', { name: /^Upper arm, left: Left and right/ });
  await expect(link).toBeVisible();

  // Tab on past the other area buttons to the chosen area's finding; following it lands on the
  // same finding in the ranked list.
  const remaining = (await buttons.count()) - 7;
  for (let i = 0; i < remaining + 1; i += 1) await page.keyboard.press('Tab');
  await expect(link).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/#finding-leftRight-upper_arm-left$/);
  await expect(findings(page).locator('#finding-leftRight-upper_arm-left')).toContainText('6.5% apart');

  // And in the table, as numbers in the lifter's unit (the mock's is inches): 36.0 and 38.5 cm.
  const row = page.getByRole('table').getByRole('row', { name: /^Upper arm\b/ }).first();
  await expect(row).toContainText('14.2 in');
  await expect(row).toContainText('15.2 in');
});

// spec: quality-13
test('choosing an area shows its newest size and the date, with a finding or without (#2522)', async ({ page, request }) => {
  await request.get(`${MOCK_API}/__reset?withPhysique=true`);
  await page.goto('/physique');
  const areas = page.getByRole('list', { name: 'Body map areas' });
  await areas.getByRole('button', { name: /^Calf, left: no findings/ }).click();
  // 38.0 and 38.6 cm, in the mock's inches.
  await expect(page.getByText(/^Calf, left: 15\.0 in on \d{4}-\d{2}-\d{2}$/)).toBeVisible();
  await expect(page.getByText('No findings for this area.')).toBeVisible();
  await areas.getByRole('button', { name: /^Upper arm, right: no findings/ }).click();
  await expect(page.getByText(/^Upper arm, right: 15\.2 in on \d{4}-\d{2}-\d{2}$/)).toBeVisible();
  await areas.getByRole('button', { name: 'Back: not measured yet' }).click();
  await expect(page.getByText('No size recorded for this area.')).toBeVisible();
  await axe(page);
});

test('on a phone, choosing an area brings its size into view (#2522)', async ({ page, request }) => {
  await request.get(`${MOCK_API}/__reset?withPhysique=true`);
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto('/physique');
  const areas = page.getByRole('list', { name: 'Body map areas' });
  for (const [area, size] of [
    [/^Neck/, /^Neck \(collar\): .* in on \d{4}-\d{2}-\d{2}$/],
    [/^Thigh, left/, /^Thigh: .* in on \d{4}-\d{2}-\d{2}, recorded without left or right$/],
    [/^Neck/, /^Neck \(collar\): .* in on \d{4}-\d{2}-\d{2}$/],
  ] as const) {
    await areas.getByRole('button', { name: area }).click();
    await expect(page.getByText(size)).toBeInViewport({ ratio: 1 });
  }
});

test('the page fits a 320 px wide screen without scrolling sideways', async ({ page, request }) => {
  await request.get(`${MOCK_API}/__reset?withPhysique=true`);
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto('/physique');
  await expect(findings(page).getByRole('heading', { name: /^1\. Forearm, left/ })).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});

test('Start a focus block fills in focus setup, and saves nothing until Save', async ({ page, request }) => {
  await request.get(`${MOCK_API}/__reset?withPhysique=true`);
  const today = localDay();
  const blocks = async () => (await (await request.get(`${MOCK_API}/v1/focus/blocks?today=${today}`)).json()) as {
    area: string;
    start: string;
    pool: { lift: string }[];
  }[];

  await page.goto('/physique');
  await findings(page).getByRole('link', { name: 'Start a Forearms focus block' }).click();
  await expect(page).toHaveURL(/\/programs\/focus\?area=Forearms$/);
  const draft = page.getByRole('region', { name: 'New Forearms focus block' });
  await expect(draft).toContainText('not saved yet');
  await expect(draft.getByRole('combobox', { name: 'Area or quality' })).toHaveValue('Forearms');
  await expect(draft.getByRole('radio', { name: /^Today,/ })).toBeChecked();
  expect(await blocks()).toEqual([]);

  const created = page.waitForResponse((res) => res.request().method() === 'POST' && new URL(res.url()).pathname === '/v1/focus/blocks');
  await draft.getByRole('button', { name: 'Save focus block' }).click();
  await created;
  await expect(page.getByRole('status').filter({ hasText: 'Saved the Forearms focus block' })).toBeVisible();
  await expect(page).toHaveURL(/\/programs\/focus$/);

  const saved = await blocks();
  expect(saved).toHaveLength(1);
  expect(saved[0]?.area).toBe('Forearms');
  expect(saved[0]?.start).toBe(today);
  expect(saved[0]?.pool.length).toBeGreaterThan(0);

  // Back on the Physique page, the finding now links to that block instead.
  await page.goto('/physique');
  await expect(findings(page).getByRole('link', { name: 'Start a Forearms focus block' })).toHaveCount(0);
  await expect(findings(page).getByRole('link', { name: 'Open the Forearms focus block' })).toBeVisible();
});

// Upright, and sideways, where the header wraps to two rows (#2385 review 34).
for (const size of [{ width: 375, height: 420 }, { width: 667, height: 375 }]) {
  test(`on a ${size.width} by ${size.height} phone, the saved message is on screen below the header after Save`, async ({ page, request }) => {
    await request.get(`${MOCK_API}/__reset?withPhysique=true`);
    await page.setViewportSize(size);
    await page.goto('/programs/focus?area=Quads');
    const draft = page.getByRole('region', { name: 'New Quads focus block' });
    const save = draft.getByRole('button', { name: 'Save focus block' });
    await expect(save).toBeEnabled();
    // Scroll anchoring would move the page with the closing draft; without it the page stays put.
    await page.addStyleTag({ content: 'html { overflow-anchor: none; }' });
    await save.evaluate((el) => window.scrollBy(0, el.getBoundingClientRect().top - 160));
    await save.click();
    const message = page.getByRole('status').filter({ hasText: 'Saved the Quads focus block' });
    await expect(message).toBeVisible();
    // The header is sticky, so "in the viewport" alone would pass with the message hidden behind it.
    await expect
      .poll(async () => {
        const [box, header] = await Promise.all([message.boundingBox(), page.getByRole('banner').boundingBox()]);
        return box !== null && header !== null && box.y >= header.y + header.height && box.y + box.height <= size.height;
      })
      .toBe(true);
  });
}

// spec: quality-13
test('focus setup with a filled-in draft passes axe', async ({ page, request }) => {
  await request.get(`${MOCK_API}/__reset?withPhysique=true`);
  await page.goto('/programs/focus?area=Quads');
  await expect(page.getByRole('region', { name: 'New Quads focus block' })).toContainText('not saved yet');
  await axe(page);
});

test('Cancel leaves focus setup without saving a block', async ({ page, request }) => {
  await request.get(`${MOCK_API}/__reset?withPhysique=true`);
  await page.goto('/programs/focus?area=Quads');
  const draft = page.getByRole('region', { name: 'New Quads focus block' });
  await draft.getByRole('button', { name: 'Cancel' }).click();
  await expect(draft).toHaveCount(0);
  const saved = (await (await request.get(`${MOCK_API}/v1/focus/blocks?today=${localDay()}`)).json()) as unknown[];
  expect(saved).toEqual([]);
});

test('a finding whose area has a running block opens that block', async ({ page, request }) => {
  await request.get(`${MOCK_API}/__reset?withPhysique=true&withFocusBlocks=${localDay()}`);
  await page.goto('/physique');
  await findings(page).getByRole('link', { name: 'Open the Biceps focus block' }).click();
  await expect(page).toHaveURL(/\/programs\/focus\?block=fb-biceps$/);
  await expect(page.getByRole('button', { name: /^Biceps.*Monthly/, expanded: true })).toBeFocused();
});

// spec: quality-13
test('a Physique setting changes the findings, and the settings page passes axe', async ({ page, request }) => {
  await request.get(`${MOCK_API}/__reset?withPhysique=true`);
  await page.goto('/settings/physique');
  await axe(page);
  const threshold = page.getByRole('spinbutton', { name: /^Flag a difference above/ });
  await threshold.fill('1');
  await page.getByRole('button', { name: 'Save Physique settings' }).click();
  await expect(page.getByText('Saved your Physique settings.')).toBeVisible();

  await page.goto('/physique');
  await expect(findings(page).getByRole('heading', { name: /^\d+\. Calf, left/ })).toBeVisible();
});

// spec: requirement-245, quality-13
test('the maintenance range saves, stays across a reload, clears, and the form passes axe with it (#2874)', async ({ page, request }) => {
  await request.get(`${MOCK_API}/__reset`);
  await page.goto('/settings/physique');
  const range = page.getByRole('group', { name: 'Maintenance range' });
  await range.getByRole('spinbutton', { name: /^Bottom, / }).fill('160');
  await range.getByRole('spinbutton', { name: /^Top, / }).fill('175');
  await page.getByRole('button', { name: 'Save Physique settings' }).click();
  await expect(page.getByText('Saved your Physique settings.')).toBeVisible();

  await page.reload();
  await expect(range.getByRole('spinbutton', { name: /^Bottom, / })).toHaveValue('160');
  await expect(range.getByRole('spinbutton', { name: /^Top, / })).toHaveValue('175');
  await axe(page);
  await range.screenshot({ path: test.info().outputPath('maintenance-range.png') });

  // A refusal points at the edge it is about.
  await range.getByRole('spinbutton', { name: /^Bottom, / }).fill('180');
  await page.getByRole('button', { name: 'Save Physique settings' }).click();
  // Scoped to the form: Next's route announcer is an alert too.
  await expect(page.getByRole('form', { name: 'Physique settings' }).getByRole('alert')).toHaveText('The bottom must be below the top.');
  await expect(range.getByRole('spinbutton', { name: /^Bottom, / })).toHaveAttribute('aria-invalid', 'true');
  await axe(page);

  await range.getByRole('spinbutton', { name: /^Bottom, / }).fill('');
  await range.getByRole('spinbutton', { name: /^Top, / }).fill('');
  await page.getByRole('button', { name: 'Save Physique settings' }).click();
  await expect(page.getByText('Saved your Physique settings.')).toBeVisible();
  await page.reload();
  await expect(range.getByRole('spinbutton', { name: /^Bottom, / })).toHaveValue('');
});

test('on a 320 px wide phone, the maintenance range fits without scrolling sideways (#2874)', async ({ page, request }) => {
  await request.get(`${MOCK_API}/__reset`);
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto('/settings/physique');
  const range = page.getByRole('group', { name: 'Maintenance range' });
  await range.getByRole('spinbutton', { name: /^Bottom, / }).fill('160');
  await range.getByRole('spinbutton', { name: /^Top, / }).fill('175');
  await range.scrollIntoViewIfNeeded();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await range.screenshot({ path: test.info().outputPath('maintenance-range-phone.png') });
});

test('a frame area measured differently from the formula says so in its setting and its finding (#2438)', async ({ page, request }) => {
  await request.get(`${MOCK_API}/__reset?withPhysique=true`);
  await page.goto('/settings/physique');
  const areas = page.getByRole('group', { name: 'Areas to compare' });
  await expect(areas.getByRole('listitem').filter({ hasText: 'Forearm' })).toContainText('may come out too low');
  await areas.getByRole('checkbox', { name: 'Forearm' }).check();
  await areas.getByRole('checkbox', { name: 'Chest' }).check();
  await page.getByRole('button', { name: 'Save Physique settings' }).click();
  await expect(page.getByText('Saved your Physique settings.')).toBeVisible();

  await page.goto('/physique');
  const frameFinding = (title: string) =>
    findings(page).getByRole('listitem').filter({ has: page.getByRole('heading', { name: new RegExp(`${title}\\s*Size against frame$`) }) });
  await expect(frameFinding('Forearm')).toContainText('measured with the fist clenched');
  await expect(frameFinding('Forearm')).toContainText('may come out too low');
  await expect(frameFinding('Chest')).not.toContainText('may come out');
  // The forearm was measured on both sides that day, the chest once (#2469).
  await expect(frameFinding('Forearm')).toContainText('the average of left and right, on 2026-12-01');
  await expect(frameFinding('Chest')).not.toContainText('average');
});

// The weigh-in form comes first on that tab, and on a phone it hid the form the link is for (#2277
// usability test). The mobile app opens the address directly; the web page follows a link.
for (const [how, open] of [
  ['opened directly', (page: Page) => page.goto('/history?tab=measurements#measurements-heading')],
  [
    'from the Physique page',
    async (page: Page) => {
      await page.goto('/physique');
      await page.getByRole('link', { name: 'Record measurements' }).click();
    },
  ],
] as const) {
  test(`Record measurements, ${how}, lands on the body form on a phone, below the header`, async ({ page, request }) => {
    await request.get(`${MOCK_API}/__reset?withPhysique=true`);
    await page.setViewportSize({ width: 375, height: 812 });
    await open(page);
    const heading = page.getByRole('heading', { name: 'Body measurements' });
    await expect(heading).toBeVisible();
    await expect
      .poll(async () => {
        const [box, header] = await Promise.all([heading.boundingBox(), page.getByRole('banner').boundingBox()]);
        return box !== null && header !== null && box.y >= header.y + header.height && box.y < 300;
      })
      .toBe(true);
  });
}

// The weigh-ins load after the page, above the body form: 60 of them pushed it 3,000 px off screen.
test.describe('once many weigh-ins have loaded above the body form', () => {
  /**
   * Opens the form on a phone with the weigh-ins held back, as a slow connection would. Returns
   * once the page's script has asked for them, which it does only after React has hydrated the page.
   * A press that comes earlier makes React hydrate there and then, and on a slow runner that press
   * focuses nothing; most likely hydrating sets the date field's value again under the pointer (#3224).
   */
  async function openForm(page: Page, request: APIRequestContext) {
    await request.get(`${MOCK_API}/__reset?withPhysique=true`);
    const entries = Array.from({ length: 60 }, (_, i) => ({
      date: new Date(Date.UTC(2026, 8, 1 + i)).toISOString().slice(0, 10),
      weight: 180 + (i % 5),
      unit: 'lbs',
    }));
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    let asked = () => {};
    const askedFor = new Promise<void>((resolve) => (asked = resolve));
    await page.route(/\/body-weight(\?|$)/, async (route) => {
      asked();
      await held;
      await route.fulfill({ json: entries, headers: { 'Access-Control-Allow-Origin': '*' } });
    });
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto('/history?tab=measurements#measurements-heading');
    await askedFor;
    await expect(page.getByRole('heading', { name: 'Body measurements' })).toBeInViewport();
    return async () => {
      release();
      await expect(page.getByRole('table', { name: 'Weigh-ins, newest first' })).toBeAttached();
    };
  }
  const topOf = async (target: Locator) => (await target.boundingBox())?.y ?? NaN;

  test('the form a link opened stays in place', async ({ page, request }) => {
    const load = await openForm(page, request);
    const heading = page.getByRole('heading', { name: 'Body measurements' });
    const before = await topOf(heading);
    await load();
    await expect.poll(async () => Math.abs((await topOf(heading)) - before)).toBeLessThan(3);
  });

  test('a field the lifter is in, further down, stays in place', async ({ page, request }) => {
    const load = await openForm(page, request);
    const field = page.getByRole('region', { name: 'Body measurements' }).getByRole('textbox').last();
    await field.click();
    const before = await topOf(field);
    await load();
    await expect.poll(async () => Math.abs((await topOf(field)) - before)).toBeLessThan(3);
    await expect(field).toBeFocused();
  });

  test('a field the lifter is in stays in place when the page is scrolled to just above the form', async ({ page, request }) => {
    const load = await openForm(page, request);
    await page.evaluate(() => window.scrollBy(0, -60));
    const field = page.getByRole('region', { name: 'Body measurements' }).getByRole('textbox').first();
    await field.focus();
    const before = await topOf(field);
    expect(await topOf(page.getByRole('heading', { name: 'Body measurements' }))).toBeGreaterThan(200);
    await load();
    await expect.poll(async () => Math.abs((await topOf(field)) - before)).toBeLessThan(3);
  });

  test('a lifter who went up to the weigh-ins stays there', async ({ page, request }) => {
    const load = await openForm(page, request);
    const weighIns = page.locator('#weight-heading');
    await weighIns.evaluate((el) => el.scrollIntoView());
    const before = await topOf(weighIns);
    await load();
    await expect.poll(async () => Math.abs((await topOf(weighIns)) - before)).toBeLessThan(3);
  });
});

test('History links to the Physique page, which links back to the Measurements tab', async ({ page, request }) => {
  await request.get(`${MOCK_API}/__reset?withPhysique=true`);
  await page.goto('/physique');
  await page.getByRole('link', { name: 'Record measurements' }).click();
  await expect(page.getByRole('tab', { name: 'Measurements' })).toHaveAttribute('aria-selected', 'true');
  await page.getByRole('link', { name: 'See what your measurements show on the Physique page' }).click();
  await expect(page.getByRole('heading', { name: 'Physique', level: 1 })).toBeVisible();
});
