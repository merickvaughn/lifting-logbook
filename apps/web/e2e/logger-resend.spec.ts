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
  await expect(page.getByText(/^Failed to log set/)).toHaveCount(0);

  await context.setOffline(false);

  await expect(tag).toHaveCount(0);
  await expect(waiting).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Edit set 1' })).toBeVisible();
  expect(posts).toEqual([{ key: expect.any(String), status: 201 }]);
});
