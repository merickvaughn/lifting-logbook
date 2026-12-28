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

import { offsetToShow, SHOW_MARGIN } from '../lib/showInScroll';
import { useTheme } from '../theme';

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

  // Where the content has come to rest; read only when a view asks to be shown, so the screen
  // doesn't take a scroll event on every frame.
  const atRest = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    offset.current = e.nativeEvent.contentOffset.y;
  };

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
        contentContainerStyle={[styles.content, align === 'start' && styles.start]}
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
  content: { flexGrow: 1, justifyContent: 'center', padding: 24 },
  start: { justifyContent: 'flex-start' },
});
