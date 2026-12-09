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
  },
  // The win32 timeout from jest.config.base.js: under a full `turbo run test` a cold React Native
  // transform can pass Jest's 5 s default (#567, #1397).
  ...(process.platform === 'win32' ? { testTimeout: 15000 } : {}),
};
