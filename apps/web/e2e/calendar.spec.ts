import { test, expect, type Page } from './fixtures';

// Mock API base. Host pinned to 127.0.0.1 (not localhost): IPv4-only dev servers + Windows
// localhost -> ::1 (#741). The PORT is injected per-run by playwright.config.ts so concurrent
// worktree runs don't collide (#746); the literal is a fallback for a bare `playwright test`.
const MOCK_API = process.env.PLAYWRIGHT_MOCK_API_URL ?? 'http://127.0.0.1:3004';

// The calendar sends the browser's calendar day as `today` (ADR-039 §5). Pinning the
// browser clock to a day inside the mock macrocycle (which starts 2025-01-06) keeps both
// the program row and the seeded focus blocks in view, and puts the January Biceps block
// eight days from its end, inside the renew prompt's window.
const TODAY = '2025-01-23';

// Warm the route once so its cold on-demand compile in Next dev can't eat the first
// test's timeout (the pattern in docs/runbooks/playwright-e2e.md, from import.spec.ts / #698).
test.beforeAll(async ({ browser }, testInfo) => {
  test.setTimeout(120_000);
  const page = await browser.newPage({ baseURL: testInfo.project.use.baseURL });
  await page.goto('/calendar', { timeout: 90_000 });
  await expect(page.getByRole('heading', { level: 1, name: 'Calendar' })).toBeVisible({ timeout: 90_000 });
  await page.close();
});

test.beforeEach(async ({ request, page }) => {
  await request.get(`${MOCK_API}/__reset?withFocusBlocks=${TODAY}`);
  await page.clock.setFixedTime(new Date(`${TODAY}T12:00:00`));
});

async function openCalendar(page: Page) {
  await page.goto('/calendar');
  // Generous first wait: Next dev compiles the route on demand on the first visit.
  await expect(page.getByRole('heading', { level: 1, name: 'Calendar' })).toBeVisible({ timeout: 90_000 });
  await expect(page.getByRole('button', { name: 'Shoulders focus block, Q1 2025, active' })).toBeVisible();
}

test('the app nav links to the calendar', async ({ page }) => {
  // Not warmed in beforeAll, so give its first compile the same headroom.
  await page.goto('/glossary', { timeout: 90_000 });
  await page.getByRole('navigation', { name: 'Primary' }).getByRole('link', { name: 'Calendar' }).click();
  await expect(page).toHaveURL(/\/calendar$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Calendar' })).toBeVisible({ timeout: 90_000 });
});

test('shows the program phases and a lane per focus series', async ({ page }) => {
  await openCalendar(page);
  await expect(page.getByRole('button', { name: 'Mesocycle 1, Jan 6 – Jan 10, 2025' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Back focus block, Q2 2025, queued' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Biceps focus block, January 2025, active' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Biceps focus block, December 2024, ended' })).toBeVisible();
  await expect(page.getByText('Today', { exact: true }).first()).toBeVisible();

  await page.getByRole('button', { name: /Mesocycle 1/ }).click();
  await expect(page.getByRole('region', { name: 'Selected program span' })).toContainText('Jan 6 – Jan 10, 2025 · 3 weeks');
});

test('an active focus block shows its progress and settings', async ({ page }) => {
  await openCalendar(page);
  await page.getByRole('button', { name: 'Shoulders focus block, Q1 2025, active' }).click();
  const card = page.getByRole('region', { name: 'Selected focus block' });
  await expect(card).toContainText('Week 4 of 13');
  await expect(card).toContainText('Lateral Raise, Face Pull');
  await expect(card).toContainText('Auto-roll to Back');
  await expect(card.getByRole('link', { name: 'Edit in Programs' })).toHaveAttribute(
    'href',
    '/programs/focus?block=fb-shoulders',
  );
});

test('"Edit in Programs" opens that focus block on the setup page', async ({ page }) => {
  await openCalendar(page);
  await page.getByRole('button', { name: 'Biceps focus block, January 2025, active' }).click();
  await page.getByRole('region', { name: 'Selected focus block' }).getByRole('link', { name: 'Edit in Programs' }).click();
  await expect(page).toHaveURL(/\/programs\/focus\?block=/);
  // Not warmed in beforeAll, so give the setup page's first compile the same headroom.
  const biceps = page.getByRole('button', { name: /^Biceps (Monthly|Quarterly)/ });
  await expect(biceps).toHaveAttribute('aria-expanded', 'true', { timeout: 90_000 });
  await expect(biceps).toBeInViewport();
  await expect(biceps).toBeFocused();
  await expect(page.getByRole('button', { name: /^Shoulders (Monthly|Quarterly)/ })).toHaveAttribute('aria-expanded', 'false');
});

test('renewing a focus block that is ending queues the next one', async ({ page }) => {
  await openCalendar(page);
  await page.getByRole('button', { name: 'Biceps focus block, January 2025, active' }).click();
  const card = page.getByRole('region', { name: 'Selected focus block' });
  await expect(card).toContainText('Biceps (January 2025) ends in 8 days');
  await card.getByRole('button', { name: 'Renew for February' }).click();
  await expect(page.getByRole('button', { name: 'Biceps focus block, February 2025, queued' })).toBeVisible();
  // A queued successor answers the prompt.
  await expect(card).not.toContainText('ends in 8 days');
});

test('an ended focus block shows its summary', async ({ page }) => {
  await openCalendar(page);
  await page.getByRole('button', { name: 'Biceps focus block, December 2024, ended' }).click();
  const card = page.getByRole('region', { name: 'Selected focus block' });
  await expect(card).toContainText('18,340 lbs');
  await expect(card).toContainText('Hammer Curl: 40 lbs × 12 (+5 lbs)');
});

/**
 * A status mark's contrast, from its painted colors: `mark` is its solid fill, or its edge when it
 * has one, against what's behind it, and `edgeOnFill` that edge against the mark's own fill.
 */
const markContrast = (el: HTMLElement | SVGElement) => {
  type Rgba = [number, number, number, number];
  const context = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('no 2d canvas');
  const rgba = (color: string): Rgba => {
    context.clearRect(0, 0, 1, 1);
    context.fillStyle = color;
    context.fillRect(0, 0, 1, 1);
    const [r = 0, g = 0, b = 0, a = 0] = context.getImageData(0, 0, 1, 1).data;
    return [r, g, b, a / 255];
  };
  const over = ([r, g, b, a]: Rgba, under: Rgba, opacity = 1): Rgba => {
    const t = a * opacity;
    return [r * t + under[0] * (1 - t), g * t + under[1] * (1 - t), b * t + under[2] * (1 - t), 1];
  };
  const luminance = (color: Rgba) => {
    const [r, g, b] = color.slice(0, 3).map((v) => {
      const c = v / 255;
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    }) as [number, number, number];
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const ratio = (a: Rgba, b: Rgba) => {
    const [x, y] = [luminance(a), luminance(b)];
    return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
  };
  let behind: Rgba = [255, 255, 255, 1];
  for (let parent = el.parentElement; parent; parent = parent.parentElement) {
    const color = rgba(getComputedStyle(parent).backgroundColor);
    if (color[3] === 1) {
      behind = color;
      break;
    }
  }
  const style = getComputedStyle(el);
  const opacity = Number(style.opacity);
  const fill = over(rgba(style.backgroundColor), behind, opacity);
  const edge = over(rgba(style.borderTopColor), fill, opacity);
  const hasEdge = parseFloat(style.borderTopWidth) > 0 && rgba(style.borderTopColor)[3] > 0;
  return { mark: ratio(hasEdge ? edge : fill, behind), edgeOnFill: ratio(edge, fill), edgeStyle: hasEdge ? style.borderTopStyle : 'none' };
};

// #2211: WCAG 2.2 SC 1.4.11 asks 3:1 of a graphic that carries meaning, as a bar's status does.
for (const [accent, mode] of [
  ['navy', 'light'],
  ['navy', 'dark'],
  ['iron', 'light'],
  ['iron', 'dark'],
] as const) {
  test(`each status and its legend swatch stand out at 3:1 under ${accent} ${mode}`, async ({ page }) => {
    await page.addInitScript(
      ([theme, colorMode]) => {
        localStorage.setItem('theme', theme);
        localStorage.setItem('color-mode', colorMode);
      },
      [accent, mode] as const,
    );
    await openCalendar(page);
    await expect(page.locator('html')).toHaveAttribute('data-theme', mode === 'dark' ? `${accent}-dark` : accent);
    for (const [bar, label, edgeStyle] of [
      ['Shoulders focus block, Q1 2025, active', 'Active', 'none'],
      ['Biceps focus block, December 2024, ended', 'Ended', 'solid'],
      ['Back focus block, Q2 2025, queued', 'Queued', 'dashed'],
    ] as const) {
      for (const mark of [page.getByRole('button', { name: bar }), page.getByText(label, { exact: true }).locator('i')]) {
        const measured = await mark.evaluate(markContrast);
        expect(measured.mark, `${label} against the page`).toBeGreaterThanOrEqual(3);
        expect(measured.edgeStyle, label).toBe(edgeStyle);
        // A pale fill is what tells Ended from Active, so the edge has to stand out from it.
        if (edgeStyle !== 'none') expect(measured.edgeOnFill, `${label}'s edge on its fill`).toBeGreaterThanOrEqual(3);
      }
    }
  });
}

// #1884: links inherit the text color, so these two read as plain text; and the rows' names
// weren't in the heading outline.
test('underlines its links to Programs, and names each row with a heading', async ({ page, request }) => {
  await request.get(`${MOCK_API}/__reset?noCurrentMacrocycle=true`);
  await page.goto('/calendar');
  await expect(page.getByRole('heading', { level: 1, name: 'Calendar' })).toBeVisible({ timeout: 90_000 });

  for (const name of ['Choose a program', 'Add one in Programs']) {
    const link = page.getByRole('link', { name });
    await expect(link).toBeVisible();
    await expect(link).toHaveCSS('text-decoration-line', 'underline');
  }
  for (const name of ['Program', 'Body weight', 'Focus']) {
    await expect(page.getByRole('heading', { level: 2, name, exact: true })).toBeVisible();
  }
});

test('removing a queued auto-roll asks first, says so, and stops the roll', async ({ page }) => {
  await openCalendar(page);
  await page.getByRole('button', { name: 'Back focus block, Q2 2025, queued' }).click();
  const card = page.getByRole('region', { name: 'Selected focus block' });
  await expect(card).toContainText('Auto-rolls from Shoulders when it ends. Removing it turns that off.');
  await card.getByRole('button', { name: 'Remove this focus block: Back (Q2 2025)' }).click();
  await card.getByRole('button', { name: 'Confirm remove: Back (Q2 2025)' }).click();
  await expect(page.getByRole('status')).toHaveText('Removed the Back (Q2 2025) focus block.');
  await expect(page.getByRole('heading', { name: 'Focus', exact: true })).toBeFocused();
  await expect(page.getByRole('button', { name: /Back focus block/ })).toHaveCount(0);

  await page.getByRole('button', { name: 'Shoulders focus block, Q1 2025, active' }).click();
  await expect(page.getByRole('region', { name: 'Selected focus block' })).toContainText('Prompt me');
});
