import { sharedTokens, themes } from '@lifting-logbook/design-tokens';
import { FOCUS_AREAS } from '@lifting-logbook/types/values';
import { render, screen } from '@testing-library/react-native';
import type { ComponentType } from 'react';
import { StyleSheet, useColorScheme } from 'react-native';

import HomeScreen from './app/(authed)/(tabs)/index';
import PhysiqueScreen from './app/(authed)/(tabs)/physique';
import WorkoutScreen from './app/(authed)/(tabs)/workout';
import { installPhysiqueApi } from './physique.stub';
import { areaColor, oklchToHex } from './lib/areaColor';
import { ThemeProvider } from './theme';

// expo-status-bar renders nothing under Jest; record its props instead.
jest.mock('expo-status-bar', () => ({ StatusBar: jest.fn(() => null) }));

const StatusBar: jest.Mock = jest.requireMock('expo-status-bar').StatusBar;

// Each screen sees its own route: Home, Workout and Physique each act only while they are shown.
let mockPath = '/';
jest.mock('expo-router', () => ({ ...jest.requireActual('expo-router'), usePathname: () => mockPath }));
const realFetch = global.fetch;

// What the device can report, as React Native types it.
type DeviceScheme = ReturnType<typeof useColorScheme>;

// React Native's own Jest setup (react-native/jest/setup.js) replaces useColorScheme with a
// jest.fn that returns 'light'; setting its return value is what the app sees as the device's
// setting. The screen is wrapped in the theme as app/_layout.tsx wraps it.
async function renderUnder(scheme: DeviceScheme, row: Row) {
  const { Screen, testID, path, setup, loaded } = row;
  jest.mocked(useColorScheme).mockReturnValue(scheme);
  mockPath = path;
  setup?.();
  render(
    <ThemeProvider>
      <Screen />
    </ThemeProvider>,
  );
  await loaded?.();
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

type Row = {
  Screen: ComponentType;
  testID: string;
  path: string;
  /** Stubs what the screen fetches. */
  setup?: () => void;
  /** Waits for the screen to finish loading, so nothing lands after the test. */
  loaded?: () => Promise<unknown>;
};

// Each signed-in screen by hand: there is no registry of screens to loop over.
describe.each<[string, Row]>([
  ['home', { Screen: HomeScreen, testID: 'home-screen', path: '/' }],
  ['workout', { Screen: WorkoutScreen, testID: 'workout-screen', path: '/workout' }],
  [
    'physique',
    {
      Screen: PhysiqueScreen,
      testID: 'physique-screen',
      path: '/physique',
      setup: installPhysiqueApi,
      loaded: () => screen.findByRole('header', { name: 'Findings' }),
    },
  ],
])('the %s screen follows the device color scheme', (_name, row) => {
  it('uses navy-dark and light status-bar content when the device is dark', async () => {
    const { background, statusBarStyle } = await renderUnder('dark', row);
    expect(background).toBe(themes['navy-dark'].colorBg);
    expect(statusBarStyle).toBe('light');
  });

  it('uses navy and dark status-bar content when the device is light', async () => {
    const { background, statusBarStyle } = await renderUnder('light', row);
    expect(background).toBe(themes.navy.colorBg);
    expect(statusBarStyle).toBe('dark');
  });

  it('falls back to light when the device reports no scheme', async () => {
    const { background, statusBarStyle } = await renderUnder('unspecified', row);
    expect(background).toBe(themes.navy.colorBg);
    expect(statusBarStyle).toBe('dark');
  });
});

describe('the two schemes', () => {
  it('give different backgrounds', () => {
    expect(themes['navy-dark'].colorBg).not.toBe(themes.navy.colorBg);
  });
});

describe('the focus areas’ colors on the phone', () => {
  it('converts oklch to the sRGB color it names', () => {
    // CSS Color 4's oklch for pure red and for white (https://www.w3.org/TR/css-color-4/#specifying-oklab-oklch).
    expect(oklchToHex('oklch(0.62796 0.25768 29.2339)')).toBe('#ff0000');
    expect(oklchToHex('oklch(1 0 0)')).toBe('#ffffff');
  });

  it.each(Object.keys(themes) as (keyof typeof themes)[])('gives every area a color React Native can draw in %s', (name) => {
    const theme = { ...sharedTokens, ...themes[name] };
    for (const area of FOCUS_AREAS) expect(areaColor(theme, area)).toMatch(/^#[0-9a-f]{6}$/);
  });
});
