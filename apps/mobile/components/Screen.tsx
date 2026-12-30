import { NavigationContext } from '@react-navigation/native';
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode, type Ref, type RefObject } from 'react';
import {
  Keyboard,
  KeyboardAvoidingView,
  ScrollView,
  StatusBar,
  StyleSheet,
  TextInput,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type View,
} from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';

import { offsetToShow, SHOW_MARGIN } from '../lib/showInScroll';
import { useTheme } from '../theme';

/** Room (dp) kept between a focused field and the keyboard: a 48 dp button and the gap above it. */
const FIELD_ROOM_BELOW = 72;
const CONTENT_PADDING = 24;
/** How long after the keyboard opens the room under the content has been laid out. */
const SETTLE_MS = 150;

type Props = {
  children: ReactNode;
  testID?: string;
  /** Drawn above the content and outside its scrolling, so it is seen however far down the page is. */
  top?: ReactNode;
  /**
   * `center` (the default) puts short content in the middle, as an empty state or a placeholder
   * reads; `start` puts it under the header, as a page of content such as Today's summary reads.
   */
  align?: 'center' | 'start';
  /** The content's scroll view, for a screen that scrolls to a place in it (#3121). */
  scrollRef?: Ref<ScrollView>;
};

/** Scrolls the screen just enough to show a view inside it; does nothing outside a `Screen`. */
const ShowViewContext = createContext<(view: View) => void>(() => {});

/**
 * Asks the screen a view is drawn in to scroll it into sight, clear of the bottom edge (#2528).
 * Nothing moves when it is already in sight, or when it can't be measured.
 */
export const useShowView = () => useContext(ShowViewContext);

/**
 * The frame every screen draws in: the theme's background, 24 dp padding, and content centred on
 * the screen or, with `align="start"`, under its header. When the keyboard opens, the frame pads
 * its content up by the keyboard's height and the content scrolls, so a form's buttons stay where
 * they can be seen and tapped (#2102).
 *
 * The app draws edge to edge (Expo SDK 55), so Android no longer resizes the window for the
 * keyboard and `softwareKeyboardLayoutMode` has nothing to resize; the padding has to come from
 * the screen itself, on both platforms. `behavior="padding"` adds the keyboard's height as padding
 * inside the themed frame; `height` shrank the frame instead and, on the emulator, left a strip of
 * the window's own color under it after the keyboard closed. `keyboardShouldPersistTaps="handled"`
 * lets the first tap on a button press it rather than only close the keyboard.
 *
 * Drawn edge to edge, that padding is less than the keyboard's height on Android, so a field low
 * on the page stayed under the keyboard (#3179). So the content also gets the keyboard's height as
 * room at its end, and the field being typed in is scrolled into view. Where the frame's padding
 * already covers the keyboard (iOS), that room is only blank space past the end of the content:
 * nothing scrolls to it unless a field needs it. Only the screen in front does this: the screens
 * under it (other tabs, the stack below) stay mounted and would otherwise scroll too.
 *
 * A view inside can ask, through {@link useShowView}, to be scrolled into sight (#2528).
 */
export function Screen({ children, testID, top, align = 'center', scrollRef }: Props) {
  const { theme } = useTheme();
  // The device's bottom inset, which the edge-to-edge app draws under; none outside a provider.
  const bottomInset = useContext(SafeAreaInsetsContext)?.bottom ?? 0;
  const scroll = useRef<ScrollView | null>(null);
  const offset = useRef(0);
  const viewport = useRef(0);
  /** The scroll view's content, which a shown view is measured against. */
  const content = useRef<View>(null);

  const setScroll = useCallback(
    (node: ScrollView | null) => {
      scroll.current = node;
      if (typeof scrollRef === 'function') scrollRef(node);
      else if (scrollRef) scrollRef.current = node;
    },
    [scrollRef],
  );

  const show = useCallback(
    (view: View) => {
      // Nothing to measure against before the content mounts and the frame is laid out.
      if (content.current === null || viewport.current <= 0) return;
      // Its place in the content, which doesn't change as the content scrolls.
      view.measureLayout(
        content.current,
        (_x, y, _width, height) => {
          const to = offsetToShow({
            top: y,
            height,
            offset: offset.current,
            viewport: viewport.current,
            gap: bottomInset + SHOW_MARGIN,
          });
          if (to === null) return;
          offset.current = to;
          scroll.current?.scrollTo({ y: to, animated: true });
        },
        () => console.warn('[screen] showView: the view could not be measured'),
      );
    },
    [bottomInset],
  );

  // How far the content is scrolled; kept in a ref, read only when a view asks to be shown or the
  // keyboard opens, so a scroll doesn't re-render the screen.
  const atRest = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    offset.current = e.nativeEvent.contentOffset.y;
  };

  // While the keyboard is open the content gets the keyboard's height as room at its end, and the
  // field being typed in is scrolled into view, with room under it for the button that usually
  // follows (#3179). It scrolls again once that room is laid out, as a scroll before is clamped.
  const keyboardTop = useRef<number | null>(null);
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  // A screen outside a navigator (none in the app today) counts as in front.
  const navigation = useContext(NavigationContext);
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
  }, []);
  useEffect(() => {
    let settle: ReturnType<typeof setTimeout> | undefined;
    const shown = Keyboard.addListener('keyboardDidShow', (e) => {
      if (navigation && !navigation.isFocused()) return;
      keyboardTop.current = e.endCoordinates.screenY;
      setKeyboardHeight(e.endCoordinates.height);
      reveal();
      // The room is laid out natively after React's own layout callbacks, so once more after that.
      settle = setTimeout(reveal, SETTLE_MS);
    });
    const hidden = Keyboard.addListener('keyboardDidHide', () => {
      keyboardTop.current = null;
      setKeyboardHeight(0);
    });
    return () => {
      clearTimeout(settle);
      shown.remove();
      hidden.remove();
    };
  }, [reveal, navigation]);

  return (
    <KeyboardAvoidingView
      testID={testID}
      behavior="padding"
      style={[styles.fill, { backgroundColor: theme.colorBg }]}
    >
      {top}
      <ScrollView
        ref={setScroll}
        // React Native types this ref as never null, though it is null until the content mounts.
        innerViewRef={content as RefObject<View>}
        // The screen scrolls itself for the keyboard, which ends no drag, and its first scroll comes
        // before the keyboard's room is drawn, so the offset follows every scroll, at most every
        // 64 ms. Following only while the keyboard was open missed that first scroll on the
        // emulator and left the field under the keyboard (#3179).
        onScroll={atRest}
        scrollEventThrottle={64}
        onContentSizeChange={reveal}
        contentContainerStyle={[
          styles.content,
          align === 'start' && styles.start,
          keyboardHeight > 0 && { paddingBottom: CONTENT_PADDING + keyboardHeight },
        ]}
        keyboardShouldPersistTaps="handled"
        onLayout={(e) => {
          viewport.current = e.nativeEvent.layout.height;
        }}
        onScrollEndDrag={atRest}
        onMomentumScrollEnd={atRest}
      >
        <ShowViewContext.Provider value={show}>{children}</ShowViewContext.Provider>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  content: { flexGrow: 1, justifyContent: 'center', padding: CONTENT_PADDING },
  start: { justifyContent: 'flex-start' },
});
