import { expect, recordLostAssets, test } from './fixtures';

// recordLostAssets feeds the "The page lost ..." error in fixtures.ts (#2422). Each test serves
// its own small page at a made-up path, so nothing here depends on the app's real files.
const PAGE = '/__lost-assets';
const STYLESHEET = '/__lost-assets.css';
const html = (body: string) => ({ contentType: 'text/html', body });

test('records a stylesheet that fails to load, and an app script that answers 404', async ({ page, context, baseURL }) => {
  const lost = recordLostAssets(context, baseURL!);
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
  const lost = recordLostAssets(context, baseURL!);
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
  // Never answered, so leaving the page cancels it.
  const pending = page.waitForRequest('**/__pending.js');
  await page.route('**/__pending.js', () => {});

  await page.goto(PAGE, { waitUntil: 'commit' });
  await pending;
  await page.goto('about:blank');

  await expect.poll(() => [...failed].sort()).toEqual([
    '/__aborted.js net::ERR_FAILED',
    '/__blocked.js net::ERR_BLOCKED_BY_CLIENT.Inspector',
    '/__other-site.js net::ERR_CONNECTION_RESET',
    '/__pending.js net::ERR_ABORTED',
  ]);
  expect(lost).toEqual([]);
});
