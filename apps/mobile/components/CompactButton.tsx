import { Pressable, Text } from 'react-native';

import { useTheme } from '../theme';

type Props = {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  /** Asks for a second tap, as Remove does after its first: drawn in the error color, its label unchanged so the second tap lands on it. */
  armed?: boolean;
  /** What a screen reader hears, when the label alone doesn't say which item it acts on. */
  accessibilityLabel?: string;
};

/**
 * A button only as wide as its label, for a row of actions or one beside a line of text (#3306):
 * at least 48 dp tall, outlined, and drawn in muted text when disabled. `Button` is the full-width one.
 */
export function CompactButton({ label, onPress, disabled = false, armed = false, accessibilityLabel = label }: Props) {
  const { theme } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: 48,
        paddingHorizontal: 14,
        justifyContent: 'center',
        borderRadius: 8,
        borderWidth: armed ? 2 : 1,
        borderColor: armed ? theme.colorErrorText : theme.colorBorderStrong,
        backgroundColor: pressed ? theme.colorSurfaceAlt : theme.colorSurface,
      })}
    >
      <Text style={{ fontSize: 14, fontWeight: '600', color: disabled ? theme.colorTextMuted : armed ? theme.colorErrorText : theme.colorText }}>
        {label}
      </Text>
    </Pressable>
  );
}
