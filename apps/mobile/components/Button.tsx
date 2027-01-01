import type { Ref } from 'react';
import { Pressable, StyleSheet, Text, type View } from 'react-native';

import { useTheme } from '../theme';

type Props = {
  label: string;
  onPress: () => void;
  /** `primary` fills with the accent color; `secondary` is an outline, for the less likely action. */
  variant?: 'primary' | 'secondary';
  disabled?: boolean;
  /** It opens a web page: shows an arrow, and a screen reader hears a link that leaves the app. */
  opensBrowser?: boolean;
  /** What a screen reader hears, when the label alone doesn't say which item it acts on. */
  accessibilityLabel?: string;
  /** For a button that opens and closes a part of the screen below it: whether that part is open. */
  expanded?: boolean;
  /** For moving a screen reader's focus to the button (`AccessibilityInfo.sendAccessibilityEvent`). */
  ref?: Ref<View>;
};

/**
 * A full-width button at least 48 dp tall, Android's minimum touch target.
 *
 * A disabled button is drawn in grey (the alternate surface, a strong border and muted text) rather
 * than faded with opacity. Fading lowered the label's contrast against its own fill to about 2.5:1
 * on the dark theme's accent (#2201); muted text on the alternate surface stays above 4.5:1 in every
 * theme, so the label still says what the button will do once it's enabled.
 */
export function Button({
  label,
  onPress,
  variant = 'primary',
  disabled = false,
  opensBrowser = false,
  accessibilityLabel = label,
  expanded,
  ref,
}: Props) {
  const { theme } = useTheme();
  const primary = variant === 'primary';
  return (
    <Pressable
      ref={ref}
      accessibilityRole={opensBrowser ? 'link' : 'button'}
      accessibilityLabel={accessibilityLabel}
      accessibilityHint={opensBrowser ? 'Opens in your browser' : undefined}
      accessibilityState={expanded === undefined ? { disabled } : { disabled, expanded }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        disabled
          ? { backgroundColor: theme.colorSurfaceAlt, borderColor: theme.colorBorderStrong, borderWidth: 1 }
          : primary
            ? { backgroundColor: pressed ? theme.colorAccentHover : theme.colorAccent }
            : { borderColor: theme.colorBorderStrong, borderWidth: 1 },
      ]}
    >
      <Text
        style={[
          styles.label,
          { color: disabled ? theme.colorTextMuted : primary ? theme.colorOnAccent : theme.colorText },
        ]}
      >
        {label}
        {opensBrowser ? ' ↗' : ''}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    minHeight: 48,
    borderRadius: 8,
    paddingHorizontal: 16,
    paddingVertical: 8,
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'stretch',
  },
  label: { fontSize: 16, fontWeight: '600', textAlign: 'center' },
});
