import { themes } from '@lifting-logbook/design-tokens';
import { render, screen } from '@testing-library/react-native';
import type { ComponentType } from 'react';
import { StyleSheet, useColorScheme } from 'react-native';

import HomeScreen from './app/(authed)/(tabs)/index';
import PhysiqueScreen from './app/(authed)/(tabs)/physique';
import WorkoutScreen from './app/(authed)/(tabs)/workout';
import { installPhysiqueApi } from './physique.stub';
import { ThemeProvider } from './theme';

// expo-status-bar renders nothing under Jest; record its props instead.
jest.mock('expo-status-bar', () => ({ StatusBar: jest.fn(() => null) }));

const StatusBar: jest.Mock = jest.requireMock('expo-status-bar').StatusBar;

// The Physique tab reads only while it is the tab shown (#3111).
jest.mock('expo-router', () => ({ ...jest.requireActual('expo-router'), usePathname: () => '/physique' }));
const realFetch = global.fetch;

// What the device can report, as React Native types it.
type DeviceScheme = ReturnType<typeof useColorScheme>;

// React Native's own Jest setup (react-native/jest/setup.js) replaces useColorScheme with a
// jest.fn that returns 'light'; setting its return value is what the app sees as the device's
// setting. The screen is wrapped in the theme as app/_layout.tsx wraps it.
function renderUnder(scheme: DeviceScheme, Screen: ComponentType, testID: string) {
  jest.mocked(useColorScheme).mockReturnValue(scheme);
  if (testID === 'physique-screen') installPhysiqueApi();
  render(
    <ThemeProvider>
      <Screen />
    </ThemeProvider>,
  );
  return {
    background: StyleSheet.flatten(screen.getByTestId(testID).props.style).backgroundColor,
    statusBarStyle: StatusBar.mock.lastCall?.[0].style,
  };
}

afterEach(() => {
  global.fetch = realFetch;
  jest.mocked(useColorScheme).mockReset();
  StatusBar.mockClear();
});

// Each signed-in screen by hand: there is no registry of screens to loop over.
describe.each([
  ['home', HomeScreen, 'home-screen'],
  ['workout', WorkoutScreen, 'workout-screen'],
  ['physique', PhysiqueScreen, 'physique-screen'],
] as const)('the %s screen follows the device color scheme', (_name, Screen, testID) => {
  it('uses navy-dark and light status-bar content when the device is dark', () => {
    const { background, statusBarStyle } = renderUnder('dark', Screen, testID);
    expect(background).toBe(themes['navy-dark'].colorBg);
    expect(statusBarStyle).toBe('light');
  });

  it('uses navy and dark status-bar content when the device is light', () => {
    const { background, statusBarStyle } = renderUnder('light', Screen, testID);
    expect(background).toBe(themes.navy.colorBg);
    expect(statusBarStyle).toBe('dark');
  });

  it('falls back to light when the device reports no scheme', () => {
    const { background, statusBarStyle } = renderUnder('unspecified', Screen, testID);
    expect(background).toBe(themes.navy.colorBg);
    expect(statusBarStyle).toBe('dark');
  });
});

describe('the two schemes', () => {
  it('give different backgrounds', () => {
    expect(themes['navy-dark'].colorBg).not.toBe(themes.navy.colorBg);
  });
});
