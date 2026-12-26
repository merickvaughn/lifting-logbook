import { expect, recordLostRequests, test } from './fixtures';

// recordLostRequests feeds the "The page lost ..." error in fixtures.ts (#2422, #2473). Each test serves
// its own small page at a made-up path, so nothing here depends on the app's real files.
const PAGE = '/__lost-assets';
const STYLESHEET = '/__lost-assets.css';
const html = (body: string) => ({ contentType: 'text/html', body });

test('records a stylesheet that fails to load, and an app script that answers 404', async ({ page, context, baseURL }) => {
  const lost = recordLostRequests(context, baseURL!);
  await page.route(`**${PAGE}`, (route) =>
    route.fulfill(html(`<link rel="stylesheet" href="${STYLESHEET}"><script src="/__missing.js"></script><h1>Loaded</h1>`)),
  );
  // Playwright can't raise ERR_NO_BUFFER_SPACE; any network error takes the same path.
  await page.route(`**${STYLESHEET}`, (route) => route.abort('connectionreset'));
  await page.route('**/__missing.js', (route) => route.fulfill({ status: 404 }));

  await page.goto(PAGE);

  await expect(page.getByRole('heading', { name: 'Loaded' })).toBeVisible();
  await expect.poll(() => [...lost].sort()).toEqual([
    `script ${baseURL}/__missing.js: HTTP 404 (requested by ${baseURL}${PAGE})`,
    `stylesheet ${baseURL}${STYLESHEET}: net::ERR_CONNECTION_RESET (requested by ${baseURL}${PAGE})`,
  ]);
});

test("ignores files a test aborts, files navigation cancels, and other sites' files", async ({ page, context, baseURL }) => {
  const lost = recordLostRequests(context, baseURL!);
  const failed: string[] = [];
  context.on('requestfailed', (request) => failed.push(`${new URL(request.url()).pathname} ${request.failure()?.errorText}`));
  await page.route(`**${PAGE}`, (route) =>
    route.fulfill(
      html(`<script async src="/__aborted.js"></script>
        <script async src="/__blocked.js"></script>
        <script async src="https://other.example/__other-site.js"></script>
        <script async src="/__pending.js"></script>`),
    ),
  );
  await page.route('**/__aborted.js', (route) => route.abort());
  await page.route('**/__blocked.js', (route) => route.abort('blockedbyclient'));
  await page.route('**/__other-site.js', (route) => route.abort('connectionreset'));
  // Leaving the page cancels any of these still in flight, which turns its reason into
  // ERR_ABORTED (#2949), so wait for each to fail with its own reason first.
  const ended = ['/__aborted.js', '/__blocked.js', '/__other-site.js'].map((path) =>
    page.waitForEvent('requestfailed', (request) => new URL(request.url()).pathname === path),
  );
  // Never answered, so leaving the page cancels it.
  const pending = page.waitForRequest('**/__pending.js');
  await page.route('**/__pending.js', () => {});

  await page.goto(PAGE, { waitUntil: 'commit' });
  await Promise.all([pending, ...ended]);
  await page.goto('about:blank');

  await expect.poll(() => [...failed].sort()).toEqual([
    '/__aborted.js net::ERR_FAILED',
    '/__blocked.js net::ERR_BLOCKED_BY_CLIENT.Inspector',
    '/__other-site.js net::ERR_CONNECTION_RESET',
    '/__pending.js net::ERR_ABORTED',
  ]);
  expect(lost).toEqual([]);
});

test('records a mock API request that gets no answer, and not one a test aborts, the page cancels or the API refuses', async ({ page, context, baseURL }) => {
  const API = 'http://mock-api.test';
  const lost = recordLostRequests(context, baseURL!, API);
  const failed: string[] = [];
  context.on('requestfailed', (request) => failed.push(`${new URL(request.url()).pathname} ${request.failure()?.errorText}`));
  const cors = { 'Access-Control-Allow-Origin': '*' };
  await page.route(`**${PAGE}`, (route) => route.fulfill(html('<h1>Loaded</h1>')));
  await page.route(`${API}/lost?today=2026-12-16`, (route) => route.abort('connectionreset'));
  await page.route(`${API}/aborted`, (route) => route.abort());
  await page.route(`${API}/refused`, (route) => route.fulfill({ status: 409, headers: cors }));
  await page.route(`${API}/pending`, () => {});

  await page.goto(PAGE);
  const refused = await page.evaluate(async (api) => {
    await fetch(`${api}/lost?today=2026-12-16`, { method: 'POST' }).catch(() => {});
    await fetch(`${api}/aborted`).catch(() => {});
    const leaving = new AbortController();
    const pending = fetch(`${api}/pending`, { signal: leaving.signal }).catch(() => {});
    leaving.abort();
    await pending;
    const refused = await fetch(`${api}/refused`);
    await refused.text(); // An unread answer can end as a cancelled request.
    return refused.status;
  }, API);

  expect(refused).toBe(409);
  await expect.poll(() => failed).toEqual([
    '/lost net::ERR_CONNECTION_RESET',
    '/aborted net::ERR_FAILED',
    '/pending net::ERR_ABORTED',
  ]);
  expect(lost).toEqual([`POST ${API}/lost?today=2026-12-16: net::ERR_CONNECTION_RESET`]);
});
