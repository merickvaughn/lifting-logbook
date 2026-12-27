import type { ReactNode } from 'react';
import { KeyboardAvoidingView, ScrollView, StyleSheet } from 'react-native';

import { useTheme } from '../theme';

type Props = {
  children: ReactNode;
  testID?: string;
  /** Drawn above the content and outside its scrolling, so it is seen however far down the page is. */
  top?: ReactNode;
  /**
   * `top` starts the content under the header instead of centring it. A screen whose content
   * grows and shrinks (a list with forms that open in place) uses it, so what is on the page
   * doesn't move under the lifter's thumb each time something opens or a message appears.
   */
  align?: 'center' | 'top';
};

/**
 * The frame every screen draws in: the theme's background, 24 dp padding, and content centred on
 * the screen. When the keyboard opens, the frame pads its content up by the keyboard's height and
 * the content scrolls, so a form's buttons stay where they can be seen and tapped (#2102).
 *
 * The app draws edge to edge (Expo SDK 55), so Android no longer resizes the window for the
 * keyboard and `softwareKeyboardLayoutMode` has nothing to resize; the padding has to come from
 * the screen itself, on both platforms. `behavior="padding"` adds the keyboard's height as padding
 * inside the themed frame; `height` shrank the frame instead and, on the emulator, left a strip of
 * the window's own color under it after the keyboard closed. `keyboardShouldPersistTaps="handled"`
 * lets the first tap on a button press it rather than only close the keyboard.
 */
export function Screen({ children, testID, top, align = 'center' }: Props) {
  const { theme } = useTheme();
  return (
    <KeyboardAvoidingView
      testID={testID}
      behavior="padding"
      style={[styles.fill, { backgroundColor: theme.colorBg }]}
    >
      {top}
      <ScrollView
        contentContainerStyle={[styles.content, align === 'top' && styles.top]}
        keyboardShouldPersistTaps="handled"
      >
        {children}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  content: { flexGrow: 1, justifyContent: 'center', padding: 24 },
  top: { justifyContent: 'flex-start' },
});
