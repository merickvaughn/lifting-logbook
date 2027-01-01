import { createContext, useCallback, useContext, useEffect, useRef, useState, type RefObject } from 'react';
import { Keyboard, StatusBar, TextInput, type ScrollView } from 'react-native';

/** Room (dp) kept between a focused field and the keyboard: a 48 dp button and the gap above it. */
const FIELD_ROOM_BELOW = 72;
/**
 * When, after the keyboard opens or focus moves, to scroll the field into view again (ms). A scroll
 * does nothing until the room under the content is laid out natively, which can take longer than
 * React's layout callbacks: on the emulator, a busy moment left every scroll before it a no-op and
 * the field under the keyboard (#3137). Each later try scrolls only while the field is still covered.
 */
const SETTLE_MS = [150, 400, 800];

/** Each mounted scroll area that makes room, oldest first; the newest one in front acts (#3137). */
const owners: { inFront: () => boolean }[] = [];

const RevealFocusedContext = createContext<() => void>(() => {});

/**
 * A text field calls what this returns when it is focused. Moving from one field to another leaves
 * the keyboard open, so no `keyboardDidShow` comes to scroll the new field into view, and the
 * lifter typed into a field under the keyboard (#3137). Outside a scroll area that makes room, it
 * does nothing.
 */
export const useRevealFocused = () => useContext(RevealFocusedContext);

export const RevealFocusedProvider = RevealFocusedContext.Provider;

/**
 * While the keyboard is open, a scroll area gets the keyboard's height as room at its end, and the
 * field being typed in is scrolled into view with room under it for the button that usually follows
 * (#3179). It scrolls again once that room is laid out, as a scroll before it is clamped.
 *
 * Shared by `Screen` and the timer's settings, which scroll inside a `Modal` over a `Screen`
 * (#3137). The keyboard's events reach every mounted area, so only the newest area that is
 * `inFront` acts: a modal's over the screen under it, and the screen in front over the stack and
 * tabs below it.
 *
 * `offset` is how far `scroll` is scrolled, which its owner keeps up to date from scroll events, and
 * `viewport` the scroll view's height, from its layout. Pass `contentSized` as the scroll view's
 * `onContentSizeChange`.
 */
export function useKeyboardRoom(
  scroll: RefObject<ScrollView | null>,
  offset: RefObject<number>,
  viewport: RefObject<number>,
  inFront: () => boolean,
) {
  const keyboardTop = useRef<number | null>(null);
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  const inFrontRef = useRef(inFront);
  inFrontRef.current = inFront;

  const reveal = useCallback(() => {
    const input = TextInput.State.currentlyFocusedInput();
    const top = keyboardTop.current;
    if (!input || top === null) return;
    input.measureInWindow((_x, y, _w, height) => {
      // On Android the window's coordinates start under the status bar and the keyboard's at the
      // top of the screen; `currentHeight` is undefined on iOS, where both start at the top.
      const overlap = y + height + FIELD_ROOM_BELOW - (top - (StatusBar.currentHeight ?? 0));
      // Not animated: a second call mid-animation would measure against a stale offset.
      if (overlap > 0) scroll.current?.scrollTo({ y: offset.current + overlap, animated: false });
    });
  }, [scroll, offset]);

  const settle = useRef<ReturnType<typeof setTimeout>[]>([]);
  const revealNowAndSettled = useCallback(() => {
    reveal();
    // The room is laid out natively after React's own layout callbacks, so again after that.
    settle.current.forEach(clearTimeout);
    settle.current = SETTLE_MS.map((ms) => setTimeout(reveal, ms));
  }, [reveal]);

  useEffect(() => {
    const me = { inFront: () => inFrontRef.current() };
    owners.push(me);
    const acting = () => [...owners].reverse().find((owner) => owner.inFront()) === me;
    const shown = Keyboard.addListener('keyboardDidShow', (e) => {
      if (!acting()) return;
      keyboardTop.current = e.endCoordinates.screenY;
      setKeyboardHeight(e.endCoordinates.height);
      revealNowAndSettled();
    });
    const hidden = Keyboard.addListener('keyboardDidHide', () => {
      keyboardTop.current = null;
      setKeyboardHeight(0);
    });
    return () => {
      settle.current.forEach(clearTimeout);
      owners.splice(owners.indexOf(me), 1);
      shown.remove();
      hidden.remove();
    };
  }, [revealNowAndSettled]);

  // A field focused while the keyboard is already open; while it is closed, `keyboardDidShow` reveals.
  const revealFocused = useCallback(() => {
    if (keyboardTop.current !== null) revealNowAndSettled();
  }, [revealNowAndSettled]);

  // Content that shrinks (a list closing above the field) pulls the scroll back with no scroll
  // event, and the reveal, which adds to `offset`, then scrolled too little: on the emulator, Note
  // stayed under the keyboard after a lift was picked in the Add form (#3137).
  const contentSized = useCallback(
    (_width: number, height: number) => {
      offset.current = Math.min(offset.current, Math.max(0, height - viewport.current));
      reveal();
    },
    [offset, viewport, reveal],
  );

  // A drag is the lifter's own scroll: a retry still waiting would pull the form back (#3137).
  const stopRevealing = useCallback(() => settle.current.forEach(clearTimeout), []);

  return { keyboardHeight, contentSized, revealFocused, stopRevealing };
}
