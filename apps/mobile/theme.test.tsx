import { themes } from '@lifting-logbook/design-tokens';
import { render, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';

import App from './App';

// react-native's index re-exports useColorScheme through a getter that requires this module,
// so mocking it here is what `useColorScheme()` returns inside the app.
jest.mock('react-native/Libraries/Utilities/useColorScheme', () => ({
  __esModule: true,
  default: jest.fn(),
}));

// expo-status-bar renders nothing under Jest; record its props instead.
jest.mock('expo-status-bar', () => ({ StatusBar: jest.fn(() => null) }));

// What the device can report: a scheme, or null or undefined when it has no setting.
type DeviceScheme = 'light' | 'dark' | null | undefined;

const useColorScheme: jest.Mock<DeviceScheme> = jest.requireMock(
  'react-native/Libraries/Utilities/useColorScheme',
).default;
const StatusBar: jest.Mock = jest.requireMock('expo-status-bar').StatusBar;

function renderUnder(scheme: DeviceScheme) {
  useColorScheme.mockReturnValue(scheme);
  render(<App />);
  return {
    background: StyleSheet.flatten(screen.getByTestId('home-screen').props.style).backgroundColor,
    statusBarStyle: StatusBar.mock.lastCall?.[0].style,
  };
}

beforeEach(() => {
  useColorScheme.mockReset();
  StatusBar.mockClear();
});

describe('the theme follows the device color scheme', () => {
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

  it.each([null, undefined])(
    'falls back to light when the device reports %s',
    (scheme) => {
      const { background, statusBarStyle } = renderUnder(scheme);
      expect(background).toBe(themes.navy.colorBg);
      expect(statusBarStyle).toBe('dark');
    },
  );

  it('gives the two schemes different backgrounds', () => {
    expect(themes['navy-dark'].colorBg).not.toBe(themes.navy.colorBg);
  });
});
