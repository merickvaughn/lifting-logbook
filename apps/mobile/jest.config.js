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
  // The win32 timeout from jest.config.base.js: under a full `turbo run test` a cold React Native
  // transform can pass Jest's 5 s default (#567, #1397).
  ...(process.platform === 'win32' ? { testTimeout: 15000 } : {}),
};
