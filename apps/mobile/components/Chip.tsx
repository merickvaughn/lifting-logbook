import { Pressable, Text } from 'react-native';

import { useTheme } from '../theme';

type Props = {
  label: string;
  /** On: filled with the accent and announced as checked. */
  on: boolean;
  onPress: () => void;
  /**
   * `radio` for one choice of a group (put the row in a `radiogroup`); `togglebutton` (the
   * default) for a chip that turns on and off by itself; `button` for a one-shot action, such as a
   * suggestion that fills a field, which has no on state to announce.
   */
  role?: 'radio' | 'togglebutton' | 'button';
  /** What a screen reader hears, when the label alone doesn't say which group it's in ("Week 2, Mon"). */
  accessibilityLabel?: string;
  /** Can't be pressed, such as while a save is running; announced as disabled and dimmed. */
  disabled?: boolean;
};

/**
 * A rounded chip for a filter, the web's filter chip: at least 48 dp tall, outlined when off and
 * filled with the accent when on, so the state doesn't rest on color alone. A row of them wraps.
 */
export function Chip({ label, on, onPress, role = 'togglebutton', accessibilityLabel = label, disabled = false }: Props) {
  const { theme } = useTheme();
  return (
    <Pressable
      accessibilityRole={role}
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ ...(role === 'button' ? {} : { checked: on }), ...(disabled ? { disabled } : {}) }}
      onPress={onPress}
      disabled={disabled || undefined}
      style={({ pressed }) => ({
        opacity: disabled ? 0.6 : 1,
        minHeight: 48,
        paddingHorizontal: 14,
        justifyContent: 'center',
        borderRadius: 999,
        borderWidth: 1,
        borderColor: on ? theme.colorAccentMark : theme.colorBorderStrong,
        backgroundColor: on ? (pressed ? theme.colorAccentHover : theme.colorAccent) : pressed ? theme.colorSurfaceAlt : theme.colorSurface,
      })}
    >
      <Text style={{ fontSize: 14, fontWeight: on ? '700' : '400', color: on ? theme.colorOnAccent : theme.colorText }}>{label}</Text>
    </Pressable>
  );
}
