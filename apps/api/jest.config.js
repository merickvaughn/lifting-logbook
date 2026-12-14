// apps/api's two heaviest specs (programs.e2e.spec.ts and programs.db.e2e.spec.ts,
// 1700+ / 1400+ lines) each bootstrap a full NestJS + Fastify app; under a full
// `npm test -w @lifting-logbook/api` parallel run on Windows, their workers can
// accumulate enough heap to OOM at load — observed directly while adding the
// body-weight DB-e2e coverage in #904 (both crashed with "Jest worker ran out
// of memory" while every one of the other 45 suites, and both files run in
// isolation, passed cleanly). This is the same failure class already fixed for
// packages/core (#419) and apps/web (#807); apps/api's config is standalone
// (does not extend jest.config.base.js — see docs/runbooks/windows-local-dev.md), so re-apply the same
// #419 pair directly here for every win32 Node: cap parallelism at 50% of CPUs
// and recycle any worker whose RSS passes 512 MB before it picks up the next
// file. Linux CI is unaffected (not win32).
//
// testTimeout: 15000 matches jest.config.base.js's win32 value (#567). Under a
// loaded full-suite Windows run, an api DB e2e test timed out at Jest's 5 s
// default and passed alone (#1517). Linux CI keeps the 5 s default, except that
// every *.db.e2e.spec.ts test gets 30 s on all platforms from
// jest.db-e2e-timeout.setup.js (#2283).
const apiWin32 =
  process.platform === 'win32'
    ? { workerIdleMemoryLimit: '512MB', maxWorkers: '50%', testTimeout: 15000 }
    : {};

/** @type {import('ts-jest').JestConfigWithTsJest} */
module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  setupFiles: ['<rootDir>/jest.env.setup.js'],
  // 30 s per-test timeout for *.db.e2e.spec.ts files on every platform (#2283).
  setupFilesAfterEnv: ['<rootDir>/jest.db-e2e-timeout.setup.js'],
  globalSetup: '<rootDir>/jest.global-setup.js',
  globalTeardown: '<rootDir>/jest.global-teardown.js',
  testMatch: ['**/*.spec.ts'],
  transform: {
    '^.+\\.tsx?$': ['ts-jest', { tsconfig: '<rootDir>/tsconfig.json' }],
  },
  transformIgnorePatterns: ['/node_modules/'],
  moduleNameMapper: {
    // Map workspace packages to their TypeScript source so tests always see
    // the in-tree version rather than the compiled dist in the root node_modules
    // (which is shared with the main checkout and may be stale in a worktree).
    '^@lifting-logbook/core$': '<rootDir>/../../packages/core/src/index.ts',
    '^@lifting-logbook/core/csv$': '<rootDir>/../../packages/core/src/csv.ts',
    '^@lifting-logbook/types$': '<rootDir>/../../packages/types/src/index.ts',
    '^@lifting-logbook/types/values$': '<rootDir>/../../packages/types/src/values.ts',
    '^@lifting-logbook/types/response-schemas$': '<rootDir>/../../packages/types/src/response-schemas.ts',
    // @src/core is a path alias used internally inside packages/core sources.
    '^@src/core$': '<rootDir>/../../packages/core/src/index.ts',
    '^@src/core/(.*)$': '<rootDir>/../../packages/core/src/$1',
  },
  // win32-only worker-memory (#904) and test-timeout (#567, #1517) mitigations;
  // no-op off win32.
  ...apiWin32,
};
