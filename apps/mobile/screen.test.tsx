import { NavigationContext, type NavigationProp, type ParamListBase } from '@react-navigation/native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { createRef } from 'react';
import { Keyboard, KeyboardAvoidingView, ScrollView, StyleSheet, Text, type View } from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';

import HomeScreen from './app/(authed)/(tabs)/index';
import WorkoutScreen from './app/(authed)/(tabs)/workout';
import { Screen, useScrollToView, useShowView } from './components/Screen';
import { ThemeProvider } from './theme';

// eslint-disable-next-line @typescript-eslint/no-require-imports -- the mock's own handle, typed
const { clerk, resetClerk } = require('@clerk/expo') as typeof import('./__mocks__/@clerk/expo');

jest.mock('expo-router', () => ({ Redirect: () => null, usePathname: () => '/' }));
jest.mock('expo-status-bar', () => ({ StatusBar: () => null }));

beforeEach(() => resetClerk());
afterEach(() => jest.restoreAllMocks());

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

  // #2528: a view inside asks the screen to show it, and the screen scrolls its own scroll view.
  it('scrolls its content to a view a child asks it to show, measured inside the content', () => {
    const inner = {};
    const scrollTo = jest.spyOn(ScrollView.prototype, 'scrollTo');
    const measureLayout = jest.fn((_relative: unknown, onSuccess: (x: number, y: number, w: number, h: number) => void) =>
      onSuccess(0, 900, 300, 100),
    );
    let ask: ((view: View) => void) | undefined;
    function Child() {
      ask = useShowView();
      return <Text>Answer</Text>;
    }
    render(
      <SafeAreaInsetsContext.Provider value={{ top: 0, right: 0, bottom: 32, left: 0 }}>
        <ThemeProvider>
          <Screen>
            <Child />
          </Screen>
        </ThemeProvider>
      </SafeAreaInsetsContext.Provider>,
    );
    const scroll = screen.UNSAFE_getByType(ScrollView);
    // Jest's ScrollView doesn't render the content view the real one hands its `innerViewRef`.
    scroll.props.innerViewRef.current = inner;
    fireEvent(scroll, 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 360, height: 600 } } });
    fireEvent(scroll, 'momentumScrollEnd', { nativeEvent: { contentOffset: { x: 0, y: 100 } } });
    act(() => ask?.({ measureLayout } as unknown as View));
    expect(measureLayout.mock.calls[0]?.[0]).toBe(inner);
    // 900 + 100 - (600 - (32 + 16)): clear of the 32 dp inset and a 16 dp margin.
    expect(scrollTo).toHaveBeenCalledWith({ y: 448, animated: true });
  });

  it('measures nothing before it is laid out, and says when a view can’t be measured', () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const measureLayout = jest.fn((_relative: unknown, _onSuccess: unknown, onFail: () => void) => onFail());
    let ask: ((view: View) => void) | undefined;
    function Child() {
      ask = useShowView();
      return <Text>Answer</Text>;
    }
    render(
      <ThemeProvider>
        <Screen>
          <Child />
        </Screen>
      </ThemeProvider>,
    );
    const scroll = screen.UNSAFE_getByType(ScrollView);
    scroll.props.innerViewRef.current = {};
    act(() => ask?.({ measureLayout } as unknown as View));
    expect(measureLayout).not.toHaveBeenCalled();
    fireEvent(scroll, 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 360, height: 600 } } });
    act(() => ask?.({ measureLayout } as unknown as View));
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/^\[screen\] showView/));
  });

  // #3302: a view asks to be put at the top, measured against the content however deep it sits.
  it('scrolls a view a child asks for to the top, 16 dp below the edge, and says when it can’t be measured', () => {
    const inner = {};
    const scrollTo = jest.spyOn(ScrollView.prototype, 'scrollTo');
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    let ask: ((view: View) => void) | undefined;
    function Child() {
      ask = useScrollToView();
      return <Text>Answer</Text>;
    }
    render(
      <ThemeProvider>
        <Screen>
          <Child />
        </Screen>
      </ThemeProvider>,
    );
    const scroll = screen.UNSAFE_getByType(ScrollView);
    scroll.props.innerViewRef.current = inner;
    const measureLayout = jest.fn((_relative: unknown, onSuccess: (x: number, y: number, w: number, h: number) => void) =>
      onSuccess(0, 900, 300, 100),
    );
    act(() => ask?.({ measureLayout } as unknown as View));
    expect(measureLayout.mock.calls[0]?.[0]).toBe(inner);
    expect(scrollTo).toHaveBeenCalledWith({ y: 884, animated: true });
    const unmeasured = jest.fn((_relative: unknown, _onSuccess: unknown, onFail: () => void) => onFail());
    act(() => ask?.({ measureLayout: unmeasured } as unknown as View));
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/^\[screen\] scrollToView/));
  });

  it('still hands a screen its scroll view (#3121)', () => {
    const ref = createRef<ScrollView>();
    render(
      <ThemeProvider>
        <Screen scrollRef={ref}>
          <Text>Content</Text>
        </Screen>
      </ThemeProvider>,
    );
    expect(ref.current).toBeInstanceOf(ScrollView);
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
