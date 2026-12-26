import { test, expect } from './fixtures';

// Mock API base. Host pinned to 127.0.0.1 (not localhost): IPv4-only dev servers + Windows
// localhost -> ::1 (#741). The PORT is injected per-run by playwright.config.ts so concurrent
// worktree runs don't collide (#746); the literal is a fallback for a bare `playwright test`.
const MOCK_API = process.env.PLAYWRIGHT_MOCK_API_URL ?? 'http://127.0.0.1:3004';

// A Log that can't reach the server is kept on the device and sent when the connection returns
// (#2878): in a real browser, with the connection really gone.

test.beforeEach(async ({ request }) => {
  await request.get(`${MOCK_API}/__reset`);
});

test('a set logged with no connection shows as not sent yet, then is sent once when the connection returns', async ({
  page,
  context,
}) => {
  await page.goto('/macrocycle/1/workout/1');
  const posts: { key: string | undefined; status: number }[] = [];
  page.on('response', (res) => {
    const req = res.request();
    if (req.method() === 'POST' && req.url().endsWith('/lift-records')) {
      posts.push({ key: req.headers()['idempotency-key'], status: res.status() });
    }
  });
  const waiting = page.getByRole('status').filter({ hasText: 'waiting to send' });
  // The row's tag, not the status line that also says it.
  const tag = page.getByText('Not sent yet', { exact: true });
  // Offline only once the page has finished its own reads.
  await page.waitForLoadState('networkidle');

  await context.setOffline(true);
  await page.getByRole('button', { name: 'Log set 1' }).click();

  await expect(tag).toBeVisible();
  await expect(page.getByRole('button', { name: 'Edit set 1' })).toBeVisible();
  await expect(waiting).toHaveText(/^1 set waiting to send\./);
  // The notice names the set (#2891).
  await expect(page.getByRole('list', { name: 'Sets waiting to send' }).getByRole('listitem')).toHaveText([
    /^Squat set 1: \d+ × \d+, workout of /,
  ]);
  await expect(page.getByText(/^Failed to log set/)).toHaveCount(0);

  await context.setOffline(false);

  await expect(tag).toHaveCount(0);
  await expect(waiting).toHaveCount(0);
  // And says the set went, rather than just vanishing (#2891).
  await expect(page.getByRole('status').filter({ hasText: 'Sets that waited are sent.' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Edit set 1' })).toBeVisible();
  expect(posts).toEqual([{ key: expect.any(String), status: 201 }]);
});

test('a set deleted while it waits is deleted on the server too, so a reload doesn’t bring it back', async ({
  page,
  context,
  request,
}) => {
  // The mock lists the sets it stores on the workout page under withGroups.
  await request.get(`${MOCK_API}/__reset?withGroups=true`);
  page.on('dialog', (dialog) => void dialog.accept());
  await page.goto('/macrocycle/1/workout/1');
  await page.waitForLoadState('networkidle');

  // The Log reaches the server, but the page gets a server error instead of its answer.
  await page.route('**/lift-records', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    await route.fetch();
    // Under load the page's own timeout can end the request first, which queues the set the same way.
    await route.fulfill({ status: 503, json: { statusCode: 503, message: 'Service Unavailable' } }).catch(() => undefined);
  });
  await page.getByRole('button', { name: 'Log set 1' }).click();
  await expect(page.getByText('Not sent yet', { exact: true })).toBeVisible();
  // Offline before the route goes, so nothing resends the set meanwhile.
  await context.setOffline(true);
  await page.unroute('**/lift-records');

  await page.getByRole('button', { name: 'Edit set 1' }).click();
  await page.getByRole('button', { name: 'Delete set 1' }).click();
  await expect(page.getByRole('button', { name: 'Log set 1' })).toBeVisible();

  const deleted = page.waitForResponse((res) => res.request().method() === 'DELETE' && /\/lift-records\//.test(res.url()));
  await context.setOffline(false);
  expect((await deleted).status()).toBe(204);

  await page.reload();
  await expect(page.getByRole('button', { name: 'Log set 1' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Edit set 1' })).toHaveCount(0);
});

// An edit or a delete of a set already saved is kept and sent the same way (#2897).
test.describe('a change to a saved set made with no connection (#2897)', () => {
  test.beforeEach(async ({ page, request }) => {
    // The mock lists the sets it stores on the workout page under withGroups, so a reload shows them.
    await request.get(`${MOCK_API}/__reset?withGroups=true`);
    page.on('dialog', (dialog) => void dialog.accept());
    await page.goto('/macrocycle/1/workout/1');
    await page.waitForLoadState('networkidle');
    await page.getByRole('button', { name: 'Log set 1' }).click();
    await expect(page.getByRole('button', { name: 'Edit set 1' })).toBeVisible();
    await page.waitForLoadState('networkidle');
  });

  test('an edit shows as not sent yet, then is stored when the connection returns', async ({ page, context }) => {
    await context.setOffline(true);
    await page.getByRole('button', { name: 'Edit set 1' }).click();
    const weight = page.getByLabel(/^Set 1 weight in lbs$/);
    await weight.fill('123');
    await page.getByRole('button', { name: 'Save set 1' }).click();

    await expect(page.getByText('Not sent yet', { exact: true })).toBeVisible();
    await expect(page.getByText(/123 lbs × /)).toBeVisible();
    await expect(page.getByText(/^Failed to save changes/)).toHaveCount(0);

    const patched = page.waitForResponse((res) => res.request().method() === 'PATCH' && /\/lift-records\//.test(res.url()));
    await context.setOffline(false);
    expect((await patched).status()).toBe(200);
    await expect(page.getByText('Not sent yet', { exact: true })).toHaveCount(0);

    await page.reload();
    await expect(page.getByText(/123 lbs × /)).toBeVisible();
  });

  test('a delete reads as not logged, then deletes the set when the connection returns', async ({ page, context }) => {
    await context.setOffline(true);
    await page.getByRole('button', { name: 'Edit set 1' }).click();
    await page.getByRole('button', { name: 'Delete set 1' }).click();

    await expect(page.getByRole('button', { name: 'Log set 1' })).toBeVisible();
    await expect(page.getByText(/^Failed to delete set/)).toHaveCount(0);
    await expect(page.getByText(/^Deleted .*, set 1, not sent yet\.$/)).toBeVisible();

    const deleted = page.waitForResponse((res) => res.request().method() === 'DELETE' && /\/lift-records\//.test(res.url()));
    await context.setOffline(false);
    expect((await deleted).status()).toBe(204);
    // Once sent, nothing says it still waits.
    await expect(page.getByText(/not sent yet\.$/)).toHaveCount(0);

    await page.reload();
    await expect(page.getByRole('button', { name: 'Log set 1' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Edit set 1' })).toHaveCount(0);
  });
});
