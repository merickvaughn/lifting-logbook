import { themes } from '@lifting-logbook/design-tokens';
import { render, screen } from '@testing-library/react-native';
import { StyleSheet, useColorScheme } from 'react-native';

import HomeScreen from './app/(authed)/(tabs)/index';
import RootLayout from './app/_layout';

// The root layout's Stack stands in for every screen; render the home screen in its place, so the
// test fails if the layout stops providing the theme the screens read. Kept outside app/, where
// Expo Router would treat a test file as a route.
jest.mock('expo-router', () => ({
  Stack: function MockStack() {
    const Screen: typeof HomeScreen = jest.requireActual('./app/(authed)/(tabs)/index').default;
    return <Screen />;
  },
  usePathname: () => '/',
}));
jest.mock('expo-status-bar', () => ({ StatusBar: () => null }));

afterEach(() => jest.mocked(useColorScheme).mockReset());

describe('the root layout', () => {
  it('gives its screens the theme for the device scheme', () => {
    jest.mocked(useColorScheme).mockReturnValue('dark');
    render(<RootLayout />);
    const style = StyleSheet.flatten(screen.getByTestId('home-screen').props.style);
    expect(style.backgroundColor).toBe(themes['navy-dark'].colorBg);
  });
});
