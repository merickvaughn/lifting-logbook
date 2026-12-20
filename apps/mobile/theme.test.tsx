import { themes } from '@lifting-logbook/design-tokens';
import { render, screen } from '@testing-library/react-native';
import { StyleSheet, useColorScheme } from 'react-native';

import HomeScreen from './app/(authed)/index';
import { ThemeProvider } from './theme';

// expo-status-bar renders nothing under Jest; record its props instead.
jest.mock('expo-status-bar', () => ({ StatusBar: jest.fn(() => null) }));

const StatusBar: jest.Mock = jest.requireMock('expo-status-bar').StatusBar;

// What the device can report, as React Native types it.
type DeviceScheme = ReturnType<typeof useColorScheme>;

// React Native's own Jest setup (react-native/jest/setup.js) replaces useColorScheme with a
// jest.fn that returns 'light'; setting its return value is what the app sees as the device's
// setting. The screen is wrapped in the theme as app/_layout.tsx wraps it.
function renderUnder(scheme: DeviceScheme) {
  jest.mocked(useColorScheme).mockReturnValue(scheme);
  render(
    <ThemeProvider>
      <HomeScreen />
    </ThemeProvider>,
  );
  return {
    background: StyleSheet.flatten(screen.getByTestId('home-screen').props.style).backgroundColor,
    statusBarStyle: StatusBar.mock.lastCall?.[0].style,
  };
}

afterEach(() => {
  jest.mocked(useColorScheme).mockReset();
  StatusBar.mockClear();
});

describe('the home screen follows the device color scheme', () => {
  it('uses navy-dark and light status-bar content when the device is dark', () => {
    const { background, statusBarStyle } = renderUnder('dark');
    expect(background).toBe(themes['navy-dark'].colorBg);
    expect(statusBarStyle).toBe('light');
  });

  it('uses navy and dark status-bar content when the device is light', () => {
    const { background, statusBarStyle } = renderUnder('light');
    expect(background).toBe(themes.navy.colorBg);
    expect(statusBarStyle).toBe('dark');
  });

  it('falls back to light when the device reports no scheme', () => {
    const { background, statusBarStyle } = renderUnder('unspecified');
    expect(background).toBe(themes.navy.colorBg);
    expect(statusBarStyle).toBe('dark');
  });

  it('gives the two schemes different backgrounds', () => {
    expect(themes['navy-dark'].colorBg).not.toBe(themes.navy.colorBg);
  });
});
