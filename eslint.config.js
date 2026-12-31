// @ts-check
const tsPlugin = require('@typescript-eslint/eslint-plugin');
const localRules = require('./tools/eslint-rules');

/** @type {import('eslint').Linter.FlatConfig[]} */
module.exports = [
  {
    ignores: [
      '**/dist/**',
      '**/node_modules/**',
      '**/.turbo/**',
      // Plain CommonJS Node utility (require.cache-clearing test harness — can't move to
      // ESM without breaking its runtime execution). @typescript-eslint/no-require-imports
      // fires on require() regardless of file extension. Same rationale as
      // tools/eslint-rules/package.json's "(no lint for eslint-rules workspace)" no-op.
      // Directory glob, not the exact filename, so a future plain-.js utility dropped in
      // this same directory doesn't silently reproduce the same require()-vs-ESM break.
      // See #887.
      'apps/api/scripts/**/*.js',
      // Same reason: the migrate job runs this with plain node from the API image, which doesn't
      // compile prisma/, so it stays CommonJS (#1522). Its .d.ts and specs are still linted.
      'apps/api/prisma/roll-back-foreign-failed-migrations.js',
    ],
  },
  // flat/recommended includes the @typescript-eslint parser and recommended rules
  // scoped to **/*.ts | **/*.tsx | **/*.mts | **/*.cts
  ...tsPlugin.configs['flat/recommended'],
  // Allow underscore-prefixed names as the conventional "intentionally unused" marker.
  {
    // .mjs too: apps/web/e2e/mock-api.mjs omits fields by rest-destructuring into _-prefixed names (#1459).
    files: ['**/*.ts', '**/*.tsx', '**/*.mts', '**/*.cts', '**/*.mjs'],
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
    },
  },
  // Enforce explicit fetch() cache semantics in apps/web. Next.js changed the default fetch()
  // caching behaviour between v14 and v15 — relying on defaults is unsafe. The custom rule
  // catches both zero/one-argument calls AND two-argument calls whose options object omits
  // both `cache` and `next` (the old `no-restricted-syntax` selector matched only
  // single-argument calls, leaving `fetch(url, { method: 'POST' })` uncovered).
  // See docs/standards/fetch-cache-semantics.md.
  {
    files: ['apps/web/**/*.ts', 'apps/web/**/*.tsx'],
    // e2e/ is the Playwright harness, not app code: it runs in Node outside Next.js, and its
    // fetch() calls go to the local mock API, never through Cloud Run IAM (#1459).
    ignores: ['**/*.spec.ts', '**/*.test.ts', '**/*.spec.tsx', '**/*.test.tsx', 'apps/web/e2e/**'],
    plugins: {
      'lifting-logbook': localRules,
    },
    rules: {
      'lifting-logbook/require-fetch-cache': 'error',
      // Forbid raw fetch() to the API and hand-built auth headers outside the typed api-client.
      // The rule allowlists the two wrapper modules (lib/api.ts, lib/client-api.ts) and the
      // metadata-server fetch (lib/gcp-identity-token.ts) internally. See
      // tools/eslint-rules/no-raw-fetch-outside-api-client.js.
      'lifting-logbook/no-raw-fetch-outside-api-client': 'error',
    },
  },
  // Enforce test coverage for error-swallowing fallbacks in Server Components and
  // API route handlers. See docs/standards/error-fallback-test-coverage.md and
  // tools/eslint-rules/no-uncovered-error-fallback.js.
  {
    files: [
      'apps/web/app/**/*.ts',
      'apps/web/app/**/*.tsx',
      // Server-side loaders shared by pages live here too (e.g. lib/loadWorkoutPlan.ts).
      // Both extensions, mirroring the app entries above, so a future lib/*.tsx
      // cannot slip past the rule.
      'apps/web/lib/**/*.ts',
      'apps/web/lib/**/*.tsx',
      'apps/api/src/**/*.ts',
    ],
    ignores: ['**/*.spec.ts', '**/*.test.ts', '**/*.spec.tsx', '**/*.test.tsx', '**/__tests__/**'],
    plugins: {
      'lifting-logbook': localRules,
    },
    rules: {
      'lifting-logbook/no-uncovered-error-fallback': 'error',
    },
  },
  // Forbid raw .$transaction() calls in the Prisma adapter layer outside the two designated
  // files (prisma-tx.util.ts, rls.interceptor.ts). Direct calls bypass the RLS GUC setup or
  // attempt to nest interactive transactions — both silently wrong. See issue #519 /
  // tools/eslint-rules/no-direct-prisma-transaction.js.
  {
    files: ['apps/api/src/adapters/prisma/**/*.ts', 'apps/api/scripts/**/*.ts'],
    ignores: ['**/*.spec.ts', '**/*.test.ts'],
    plugins: { 'lifting-logbook': localRules },
    rules: { 'lifting-logbook/no-direct-prisma-transaction': 'error' },
  },
  // API specs build their Nest app with createTestApp (apps/api/src/testing/create-test-app.ts),
  // which applies configureApp, the same setup main.ts uses. Before #1657, 52 specs built their
  // own apps with filters and pipes that had drifted from production. A spec that genuinely
  // needs a different setup disables this rule on the line, with a comment saying why.
  {
    files: ['apps/api/src/**/*.spec.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector:
            "CallExpression > MemberExpression.callee[property.name=/^(createNestApplication|useGlobalFilters|useGlobalPipes|useGlobalInterceptors)$/]",
          message: 'Build the app with createTestApp() from src/testing/create-test-app.ts, which applies configureApp (#1657).',
        },
        {
          selector: "CallExpression > MemberExpression.callee[object.name='NestFactory'][property.name='create']",
          message: 'Build the app with createTestApp() from src/testing/create-test-app.ts, which applies configureApp (#1657).',
        },
      ],
    },
  },
  // A waitFor's first check usually fails, and a failing toBeNull() pretty-prints the React Native
  // element it found: 1.9 s for one card, which ran a mobile test past its 15 s limit in CI (#3433).
  {
    files: ['apps/mobile/**/*.test.ts', 'apps/mobile/**/*.test.tsx'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: "CallExpression[callee.name='waitFor'] CallExpression[callee.property.name='toBeNull'][callee.object.callee.name='expect']",
          message: 'Inside waitFor, poll with a boolean: expect(query(...) === null).toBe(true). A failing toBeNull() prints the element it found, which can take seconds (#3433).',
        },
      ],
    },
  },
];
