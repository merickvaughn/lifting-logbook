/**
 * jest-expo runs tests through Expo's Babel preset with React Native's mocks
 * (https://docs.expo.dev/develop/unit-testing/). It is built on Jest 29, so this workspace pins
 * its own Jest 29 rather than the root's Jest 30, and it can't extend `jest.config.base.js`,
 * whose ts-jest preset would replace jest-expo's transform.
 */
module.exports = {
  preset: 'jest-expo',
  // Test the token source, not a possibly stale `dist`, as apps/web's Jest config does.
  moduleNameMapper: {
    '^@lifting-logbook/design-tokens$': '<rootDir>/../../packages/design-tokens/src/index.ts',
    '^@lifting-logbook/api-client$': '<rootDir>/../../packages/api-client/src/index.ts',
    '^@lifting-logbook/core$': '<rootDir>/../../packages/core/src/index.ts',
    // view-models/dataExport names a sets download with core's CSV helper (#3233).
    '^@lifting-logbook/core/csv$': '<rootDir>/../../packages/core/src/csv.ts',
    // core's own source imports itself by this alias.
    '^@src/core/(.*)$': '<rootDir>/../../packages/core/src/$1',
    '^@lifting-logbook/view-models/(.*)$': '<rootDir>/../../packages/view-models/src/$1.ts',
    '^@lifting-logbook/types$': '<rootDir>/../../packages/types/src/index.ts',
    '^@lifting-logbook/types/(.*)$': '<rootDir>/../../packages/types/src/$1.ts',
    // expo-router/testing-library is hoisted to the root, so from there it would miss this
    // workspace's testing library and find the root's Jest 30 `expect`, which has no
    // `build/matchers`. Point both at this workspace's copies.
    // Resolved from here, so the paths follow the packages wherever npm puts them.
    '^expect/build/matchers$': require.resolve('expect/build/matchers', { paths: [__dirname] }),
    '^@testing-library/react-native$': require.resolve('@testing-library/react-native', {
      paths: [__dirname],
    }),
  },
  setupFiles: ['<rootDir>/jest.setup.ts'],
  // jest.config.base.js's timeout, on every platform here: the first test to render Expo Router
  // pays for its cold React Native transform, which took over 5 s on Linux CI while the other
  // workspaces' suites ran beside it (#567, #1397, and CI runs 48723804959 and 48725038672).
  testTimeout: 15000,
  // On Windows Jest otherwise runs one worker per CPU but one: 15 on a 16-thread machine, which
  // with view-models beside it peaked at 9.4 GB. Four workers peaked at 2.6 GB (#3227).
  ...(process.platform === 'win32' ? { maxWorkers: 4 } : {}),
};
