// Gives every test in a `*.db.e2e.spec.ts` file a 30 s timeout unless the test
// passes its own (#2283).
//
// These tests make several real Postgres round trips, and in CI they share one
// database with the other Jest workers. In the merge-queue run for PR #2263 an
// import request in another DB suite took 23.5 s, and three DB e2e tests with
// no timeout of their own failed at Jest's 5 s default on Linux. 30 s matches
// the DB_E2E_HOOK_TIMEOUT_MS the DB suites already give their hooks. Other
// test files keep the config's testTimeout, so a hang there still fails fast.
//
// jest.setTimeout here affects only the file being set up, and an explicit
// per-test or per-hook timeout still wins over it.
const DB_E2E_TEST_TIMEOUT_MS = 30_000;

if (/\.db\.e2e\.spec\.ts$/.test(expect.getState().testPath ?? '')) {
  jest.setTimeout(DB_E2E_TEST_TIMEOUT_MS);
}
