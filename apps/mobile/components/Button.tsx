import { Pressable, StyleSheet, Text } from 'react-native';

import { useTheme } from '../theme';

type Props = {
  label: string;
  onPress: () => void;
  /** `primary` fills with the accent color; `secondary` is an outline, for the less likely action. */
  variant?: 'primary' | 'secondary';
  disabled?: boolean;
};

/** A full-width button at least 48 dp tall, Android's minimum touch target. */
export function Button({ label, onPress, variant = 'primary', disabled = false }: Props) {
  const { theme } = useTheme();
  const primary = variant === 'primary';
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        primary
          ? { backgroundColor: pressed ? theme.colorAccentHover : theme.colorAccent }
          : { borderColor: theme.colorBorderStrong, borderWidth: 1 },
        disabled && styles.disabled,
      ]}
    >
      <Text style={[styles.label, { color: primary ? theme.colorOnAccent : theme.colorText }]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    minHeight: 48,
    borderRadius: 8,
    paddingHorizontal: 16,
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'stretch',
  },
  label: { fontSize: 16, fontWeight: '600' },
  disabled: { opacity: 0.5 },
});
