import { NavigationContext } from '@react-navigation/native';
import { createContext, useCallback, useContext, useRef, type ReactNode, type Ref, type RefObject } from 'react';
import {
  KeyboardAvoidingView,
  ScrollView,
  StyleSheet,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type View,
} from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';

import { offsetToShow, SHOW_MARGIN, TOP_MARGIN } from '../lib/showInScroll';
import { RevealFocusedProvider, useKeyboardRoom } from '../lib/useKeyboardRoom';
import { useTheme } from '../theme';

const CONTENT_PADDING = 24;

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

/** Scrolls the screen to put a view at its top; does nothing outside a `Screen`. */
const ScrollToViewContext = createContext<(view: View) => void>(() => {});

/**
 * Asks the screen a view is drawn in to scroll it to the top, a little below the edge (#3302).
 * It is measured against the content, so it lands the same however deep the view is nested.
 */
export const useScrollToView = () => useContext(ScrollToViewContext);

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
 * A view inside can ask, through {@link useShowView}, to be scrolled into sight (#2528), or through
 * {@link useScrollToView} to be scrolled to the top (#3302).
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

  // Measures a view's place in the content, which doesn't change as the content scrolls, and
  // scrolls to the offset `target` picks from it (null: leave the scroll where it is).
  const scrollFor = useCallback(
    (view: View, name: string, target: (top: number, height: number) => number | null) => {
      if (content.current === null) return;
      view.measureLayout(
        content.current,
        (_x, y, _width, height) => {
          const to = target(y, height);
          if (to === null) return;
          offset.current = to;
          scroll.current?.scrollTo({ y: to, animated: true });
        },
        () => console.warn(`[screen] ${name}: the view could not be measured`),
      );
    },
    [],
  );

  const show = useCallback(
    (view: View) => {
      // Nothing to measure against before the frame is laid out.
      if (viewport.current <= 0) return;
      scrollFor(view, 'showView', (top, height) =>
        offsetToShow({
          top,
          height,
          offset: offset.current,
          viewport: viewport.current,
          gap: bottomInset + SHOW_MARGIN,
        }),
      );
    },
    [bottomInset, scrollFor],
  );

  const scrollToView = useCallback(
    (view: View) => scrollFor(view, 'scrollToView', (top) => Math.max(0, top - TOP_MARGIN)),
    [scrollFor],
  );

  // How far the content is scrolled; kept in a ref, read only when a view asks to be shown or the
  // keyboard opens, so a scroll doesn't re-render the screen.
  const atRest = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    offset.current = e.nativeEvent.contentOffset.y;
  };

  // While the keyboard is open the content gets its height as room at its end, and the field being
  // typed in is scrolled into view, when the keyboard opens and when focus moves to another field
  // (#3179, #3137). A screen outside a navigator (none in the app today) counts as in front.
  const navigation = useContext(NavigationContext);
  const inFront = useCallback(() => !navigation || navigation.isFocused(), [navigation]);
  const { keyboardHeight, contentSized, revealFocused, stopRevealing } = useKeyboardRoom(scroll, offset, viewport, inFront);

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
        onScrollBeginDrag={stopRevealing}
        scrollEventThrottle={64}
        onContentSizeChange={contentSized}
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
        <ShowViewContext.Provider value={show}>
          <ScrollToViewContext.Provider value={scrollToView}>
            <RevealFocusedProvider value={revealFocused}>{children}</RevealFocusedProvider>
          </ScrollToViewContext.Provider>
        </ShowViewContext.Provider>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  content: { flexGrow: 1, justifyContent: 'center', padding: CONTENT_PADDING },
  start: { justifyContent: 'flex-start' },
});
