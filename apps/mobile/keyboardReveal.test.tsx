import { TIMER_FIELD_COPY, defaultTimerSettings } from '@lifting-logbook/core';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { useRef } from 'react';
import { Keyboard, ScrollView, StatusBar, StyleSheet, Text, TextInput } from 'react-native';

import { Screen } from './components/Screen';
import { TextField } from './components/TextField';
import { TimerSettingsView } from './components/timer/TimerSettingsView';
import { useKeyboardRoom } from './lib/useKeyboardRoom';
import { ThemeProvider } from './theme';

// spec: quality-22
// #3137: moving from one field to another leaves the keyboard open, so no `keyboardDidShow` comes
// to scroll the new field into view; the field asks on focus. The timer's settings, in a modal
// over a screen, make their own room.

/** The keyboard: its top at 500 on the screen, 300 tall. */
const KEYBOARD = { endCoordinates: { screenY: 500, height: 300 } };
/** A focused field with its top at 700 in the window and 48 tall: under the keyboard. */
const FIELD = { y: 700, height: 48 };
/** How far that field is scrolled: its bottom and 72 dp of room, to above the keyboard's top. */
const OVERLAP = FIELD.y + FIELD.height + 72 - (KEYBOARD.endCoordinates.screenY - (StatusBar.currentHeight ?? 0));

let shows: ((e: unknown) => void)[] = [];
let scrollTo: jest.SpyInstance;

beforeEach(() => {
  jest.useFakeTimers();
  shows = [];
  const addListener = Keyboard.addListener.bind(Keyboard);
  jest.spyOn(Keyboard, 'addListener').mockImplementation((event, handler) => {
    if (event === 'keyboardDidShow') shows.push(handler as (e: unknown) => void);
    return addListener(event, handler);
  });
  jest.spyOn(TextInput.State, 'currentlyFocusedInput').mockReturnValue({
    measureInWindow: (callback: (x: number, y: number, w: number, h: number) => void) => callback(0, FIELD.y, 300, FIELD.height),
  } as unknown as ReturnType<typeof TextInput.State.currentlyFocusedInput>);
  scrollTo = jest.spyOn(ScrollView.prototype, 'scrollTo').mockImplementation(() => {});
  // `spyOn` hands back the spy an earlier test left on the prototype, with its calls.
  scrollTo.mockClear();
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

const openKeyboard = () => act(() => shows.forEach((show) => show(KEYBOARD)));
const room = (testID: string) =>
  StyleSheet.flatten(screen.getByTestId(testID).findByType(ScrollView).props.contentContainerStyle).paddingBottom;

describe('a field focused while the keyboard is open (#3137)', () => {
  function Form() {
    return (
      <ThemeProvider>
        <Screen testID="form">
          <TextField label="Weight" value="" onChangeText={() => {}} />
          <TextField label="Note" value="" onChangeText={() => {}} />
        </Screen>
      </ThemeProvider>
    );
  }

  it('is scrolled into view, though no keyboardDidShow comes', () => {
    render(<Form />);
    openKeyboard();
    scrollTo.mockClear();
    fireEvent(screen.getByLabelText('Note'), 'focus');
    expect(scrollTo).toHaveBeenCalledWith({ y: OVERLAP, animated: false });
  });

  it('counts from where the content was pulled back to when it shrank, with no scroll event', () => {
    render(<Form />);
    const view = screen.getByTestId('form').findByType(ScrollView);
    act(() => {
      view.props.onLayout({ nativeEvent: { layout: { x: 0, y: 0, width: 400, height: 600 } } });
      view.props.onScroll({ nativeEvent: { contentOffset: { x: 0, y: 184 } } });
    });
    openKeyboard();
    // A list above the field closes: the content now fits, so the view is back at its top.
    act(() => view.props.onContentSizeChange(400, 500));
    scrollTo.mockClear();
    fireEvent(screen.getByLabelText('Note'), 'focus');
    expect(scrollTo).toHaveBeenCalledWith({ y: OVERLAP, animated: false });
  });

  it('tries again until the field is out from under the keyboard, as a scroll can do nothing at first', () => {
    render(<Form />);
    openKeyboard();
    scrollTo.mockClear();
    fireEvent(screen.getByLabelText('Note'), 'focus');
    // The room under the content isn't laid out yet, so these scrolls do nothing and the field stays put.
    act(() => jest.advanceTimersByTime(400));
    expect(scrollTo).toHaveBeenCalledTimes(3);
    // The room lands and the scroll now moves the field above the keyboard: the last try does nothing.
    jest.spyOn(TextInput.State, 'currentlyFocusedInput').mockReturnValue({
      measureInWindow: (callback: (x: number, y: number, w: number, h: number) => void) =>
        callback(0, FIELD.y - OVERLAP, 300, FIELD.height),
    } as unknown as ReturnType<typeof TextInput.State.currentlyFocusedInput>);
    act(() => jest.advanceTimersByTime(400));
    expect(scrollTo).toHaveBeenCalledTimes(3);
    expect(scrollTo).toHaveBeenLastCalledWith({ y: OVERLAP, animated: false });
  });

  it('tries a last time 800 ms after focus, for a room laid out late', () => {
    render(<Form />);
    openKeyboard();
    scrollTo.mockClear();
    fireEvent(screen.getByLabelText('Note'), 'focus');
    act(() => jest.advanceTimersByTime(799));
    expect(scrollTo).toHaveBeenCalledTimes(3);
    act(() => jest.advanceTimersByTime(1));
    expect(scrollTo).toHaveBeenCalledTimes(4);
  });

  it('stops trying once the lifter drags the form', () => {
    render(<Form />);
    openKeyboard();
    scrollTo.mockClear();
    fireEvent(screen.getByLabelText('Note'), 'focus');
    act(() => screen.getByTestId('form').findByType(ScrollView).props.onScrollBeginDrag());
    act(() => jest.advanceTimersByTime(1000));
    expect(scrollTo).toHaveBeenCalledTimes(1);
  });

  it('leaves the scrolling to keyboardDidShow while the keyboard is closed', () => {
    render(<Form />);
    fireEvent(screen.getByLabelText('Note'), 'focus');
    expect(scrollTo).not.toHaveBeenCalled();
  });

  it('still calls the field’s own onFocus', () => {
    const onFocus = jest.fn();
    render(
      <ThemeProvider>
        <Screen>
          <TextField label="Note" value="" onChangeText={() => {}} onFocus={onFocus} />
        </Screen>
      </ThemeProvider>,
    );
    fireEvent(screen.getByLabelText('Note'), 'focus');
    expect(onFocus).toHaveBeenCalledTimes(1);
  });
});

describe('a scroll area over a screen, as a modal is (#3137)', () => {
  function Over() {
    const scroll = useRef<ScrollView | null>(null);
    const offset = useRef(0);
    const viewport = useRef(0);
    const { keyboardHeight } = useKeyboardRoom(scroll, offset, viewport, () => true);
    return (
      <ScrollView ref={scroll} testID="over" contentContainerStyle={keyboardHeight > 0 && { paddingBottom: keyboardHeight }}>
        <Text>Over</Text>
      </ScrollView>
    );
  }

  it('makes the room itself, and the screen under it makes none', () => {
    render(
      <ThemeProvider>
        <Screen testID="under">
          <Text>Under</Text>
        </Screen>
        <Over />
      </ThemeProvider>,
    );
    openKeyboard();
    expect(screen.getByTestId('over').props.contentContainerStyle).toEqual({ paddingBottom: 300 });
    // Only the frame's own 24 dp `padding`.
    expect(room('under')).toBeUndefined();
  });
});

describe('the timer’s settings (#3137)', () => {
  it('make room for the keyboard and scroll a duration being typed into view', () => {
    render(
      <ThemeProvider>
        <TimerSettingsView
          settings={defaultTimerSettings()}
          effectiveLifts={[]}
          updateSettings={() => undefined}
          settingsReady
          notificationPermission="granted"
          askNotificationPermission={() => {}}
          onBack={() => {}}
          onOpenWebSettings={() => {}}
        />
      </ThemeProvider>,
    );
    openKeyboard();
    expect(StyleSheet.flatten(screen.getByTestId('timer-settings-sheet').props.contentContainerStyle).paddingBottom).toBe(32 + 300);
    scrollTo.mockClear();
    fireEvent(screen.getAllByLabelText(TIMER_FIELD_COPY.workSet.label)[0], 'focus');
    expect(scrollTo).toHaveBeenCalledWith({ y: OVERLAP, animated: false });
  });
});
