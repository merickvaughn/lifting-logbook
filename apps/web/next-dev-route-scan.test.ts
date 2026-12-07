/**
 * @jest-environment node
 *
 * Locks down the patch in patches/next+16.2.4.patch (#1723), a backport of
 * vercel/next.js#102735. `next dev` builds its route list from Watchpack's `aggregated`
 * events, which Watchpack fires without awaiting the async listener. On a slow first scan
 * of app/ (the Linux CI runner), the events overlap, and an older scan that hadn't yet seen
 * the deeper routes could publish its route list last. Those routes then 404 for the
 * whole run: manage-lifts-edit.spec.ts dropped PRs from the merge queue this way.
 *
 * Fails if the patch isn't applied (postinstall skipped or removed). Once Next ships the
 * upstream fix, patch-package stops applying the patch: delete it, and this test still
 * passes, since upstream wraps the listener in the same serializeAndCoalesce.
 */
import fs from 'node:fs';

test("next dev's route scans never overlap", () => {
  const source = fs.readFileSync(require.resolve('next/dist/server/lib/router-utils/setup-dev-bundler.js'), 'utf8');

  expect(source).toMatch(/serializeAndCoalesce/);
  expect(source).not.toMatch(/wp\.on\('aggregated', async/);
});
