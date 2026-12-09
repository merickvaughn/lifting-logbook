/**
 * jest-expo runs tests through Expo's Babel preset with React Native's mocks
 * (https://docs.expo.dev/develop/unit-testing/). It is built on Jest 29, so this workspace pins
 * its own Jest 29 rather than the root's Jest 30.
 */
module.exports = {
  preset: 'jest-expo',
};
