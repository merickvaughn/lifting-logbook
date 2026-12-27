import { render, screen } from '@testing-library/react-native';
import { KeyboardAvoidingView, ScrollView, Text } from 'react-native';

import HomeScreen from './app/(authed)/index';
import WorkoutScreen from './app/(authed)/workout';
import { Screen } from './components/Screen';
import { ThemeProvider } from './theme';

// eslint-disable-next-line @typescript-eslint/no-require-imports -- the mock's own handle, typed
const { clerk, resetClerk } = require('@clerk/expo') as typeof import('./__mocks__/@clerk/expo');

jest.mock('expo-router', () => ({ Redirect: () => null, usePathname: () => '/' }));
jest.mock('expo-status-bar', () => ({ StatusBar: () => null }));

beforeEach(() => resetClerk());

// #2102: a form's buttons stay above the keyboard because the screen pads its content up by the
// keyboard's height and scrolls. Kept outside app/, where Expo Router would treat a test file as a route.
describe('Screen', () => {
  it('moves out of the keyboard’s way and scrolls, letting a tap reach a button', () => {
    render(
      <ThemeProvider>
        <Screen testID="frame">
          <Text>Form</Text>
        </Screen>
      </ThemeProvider>,
    );
    const frame = screen.UNSAFE_getByType(KeyboardAvoidingView);
    expect(frame.props.testID).toBe('frame');
    // `padding` keeps the space it frees inside the themed frame; `height` left a strip of the
    // window's own color under the frame on Android after the keyboard closed.
    expect(frame.props.behavior).toBe('padding');
    const scroll = screen.UNSAFE_getByType(ScrollView);
    expect(scroll.props.keyboardShouldPersistTaps).toBe('handled');
    expect(screen.getByText('Form')).toBeTruthy();
  });

  it('centres its content unless asked to start it at the top (#2881)', () => {
    const justify = () => {
      const style = [screen.UNSAFE_getByType(ScrollView).props.contentContainerStyle].flat(Infinity);
      return Object.assign({}, ...style.filter(Boolean)).justifyContent;
    };
    render(
      <ThemeProvider>
        <Screen>
          <Text>Form</Text>
        </Screen>
      </ThemeProvider>,
    );
    expect(justify()).toBe('center');
    screen.unmount();
    render(
      <ThemeProvider>
        <Screen align="top">
          <Text>List</Text>
        </Screen>
      </ThemeProvider>,
    );
    expect(justify()).toBe('flex-start');
  });

  // The sign-in screen isn't framed: Clerk's native view (#3104) fills it and lays out its own
  // form above the keyboard, and it can't sit in a ScrollView.
  it.each([
    ['home', HomeScreen, 'home-screen'],
    ['workout', WorkoutScreen, 'workout-screen'],
  ])('frames the %s screen', (_name, Component, testID) => {
    clerk.isSignedIn = true;
    render(
      <ThemeProvider>
        <Component />
      </ThemeProvider>,
    );
    expect(screen.UNSAFE_getByType(KeyboardAvoidingView).props.testID).toBe(testID);
  });
});
