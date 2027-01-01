import { useMemo } from 'react';
import { Pressable, StyleSheet, Text } from 'react-native';

import { useTheme, type Theme } from '../theme';

type Props = {
  label: string;
  /** Said under the label and read as the option's hint, as the web's fieldsets give each choice one. */
  hint?: string;
  checked: boolean;
  disabled?: boolean;
  onPress: () => void;
};

/**
 * One option of a radio group, at least 48 dp tall. The chosen one shows a filled mark as well as its
 * accent edge and fill, so the choice doesn't rest on colour alone (WCAG SC 1.4.1). Put options in a
 * `View` with `accessibilityRole="radiogroup"` and the group's name as its label.
 */
export function RadioOption({ label, hint, checked, disabled = false, onPress }: Props) {
  const { theme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityLabel={label}
      accessibilityHint={hint}
      accessibilityState={{ checked, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={[styles.option, checked ? styles.checked : null, disabled ? styles.disabled : null]}
    >
      <Text style={styles.label}>
        {checked ? '● ' : '○ '}
        {label}
      </Text>
      {hint ? <Text style={styles.hint}>{hint}</Text> : null}
    </Pressable>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    option: {
      minHeight: 48,
      justifyContent: 'center',
      gap: 2,
      borderWidth: 1,
      borderColor: theme.colorBorderStrong,
      borderRadius: 8,
      paddingHorizontal: 12,
      paddingVertical: 8,
    },
    checked: { borderColor: theme.colorAccentMark, backgroundColor: theme.colorAccentSoft },
    disabled: { opacity: 0.6 },
    label: { fontSize: 16, color: theme.colorText },
    hint: { fontSize: 14, color: theme.colorTextMuted },
  });
}
