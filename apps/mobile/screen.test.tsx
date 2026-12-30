import { NavigationContext, type NavigationProp, type ParamListBase } from '@react-navigation/native';
import { act, render, screen } from '@testing-library/react-native';
import { Keyboard, KeyboardAvoidingView, ScrollView, StyleSheet, Text } from 'react-native';

import HomeScreen from './app/(authed)/(tabs)/index';
import WorkoutScreen from './app/(authed)/(tabs)/workout';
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

  // The screens under the one in front stay mounted; only the one in front makes room (#3179 review).
  it('makes room for the keyboard only on the screen in front', () => {
    const shows: ((e: unknown) => void)[] = [];
    const addListener = Keyboard.addListener.bind(Keyboard);
    jest.spyOn(Keyboard, 'addListener').mockImplementation((event, handler) => {
      if (event === 'keyboardDidShow') shows.push(handler as (e: unknown) => void);
      return addListener(event, handler);
    });
    const behind = { isFocused: () => false } as unknown as NavigationProp<ParamListBase>;
    render(
      <ThemeProvider>
        <NavigationContext.Provider value={behind}>
          <Screen testID="behind">
            <Text>Behind</Text>
          </Screen>
        </NavigationContext.Provider>
        <Screen testID="front">
          <Text>Front</Text>
        </Screen>
      </ThemeProvider>,
    );
    act(() => shows.forEach((show) => show({ endCoordinates: { screenY: 500, height: 300 } })));
    const room = (testID: string) =>
      StyleSheet.flatten(screen.getByTestId(testID).findByType(ScrollView).props.contentContainerStyle).paddingBottom;
    expect(room('front')).toBe(324);
    // No room added: only the frame's own 24 dp `padding`.
    expect(room('behind')).toBeUndefined();
    jest.restoreAllMocks();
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

  // Today is a page of content under its tab's header, not an empty state: it starts at the top
  // rather than floating in the middle of the screen (#3128).
  it('starts Today under its header, and centres a screen that asks for nothing else', () => {
    const justify = () => StyleSheet.flatten(screen.UNSAFE_getByType(ScrollView).props.contentContainerStyle).justifyContent;
    clerk.isSignedIn = true;
    const { unmount } = render(
      <ThemeProvider>
        <HomeScreen />
      </ThemeProvider>,
    );
    expect(justify()).toBe('flex-start');
    unmount();
    render(
      <ThemeProvider>
        <Screen>
          <Text>Empty</Text>
        </Screen>
      </ThemeProvider>,
    );
    expect(justify()).toBe('center');
  });
});
