import { useId } from 'react';
import { Text, TextInput, View, type TextInputProps } from 'react-native';

import { useRevealFocused } from '../lib/useKeyboardRoom';
import { useTheme } from '../theme';

type Props = Omit<TextInputProps, 'style' | 'accessibilityLabel' | 'onChangeText' | 'value'> & {
  label: string;
  value: string;
  onChangeText: (text: string) => void;
  /** Shown under the field and announced; the field's edge turns the error color. */
  error?: string | null;
  /**
   * What a screen reader calls the field, when the label alone doesn't say which item it belongs
   * to, such as one of many "Sets" boxes. It should start with the label.
   */
  accessibilityLabel?: string;
};

/**
 * A labelled text field at least 48 dp tall. Its edge uses `colorBorderField`, which keeps 3:1
 * against the background (WCAG SC 1.4.11), as the sign-in and weigh-in fields do (#2231, #2543).
 * The label names the field for a screen reader too, unless `accessibilityLabel` gives a fuller name.
 */
export function TextField({ label, error, accessibilityLabel, onFocus, ...input }: Props) {
  const { theme } = useTheme();
  const revealFocused = useRevealFocused();
  const labelId = `field-${useId()}`;
  const hasError = error !== undefined && error !== null && error !== '';
  return (
    <View style={{ gap: 4 }}>
      <Text nativeID={labelId} style={{ fontSize: 14, fontWeight: '600', color: theme.colorText }}>
        {label}
      </Text>
      <TextInput
        {...input}
        onFocus={(e) => {
          revealFocused();
          onFocus?.(e);
        }}
        accessibilityLabel={accessibilityLabel ?? label}
        // Android reads a labelled-by field by its label's text, so a fuller name drops the link.
        {...(accessibilityLabel === undefined && { accessibilityLabelledBy: labelId })}
        placeholderTextColor={theme.colorTextMuted}
        style={{
          minHeight: 48,
          borderWidth: 1,
          borderColor: hasError ? theme.colorErrorText : theme.colorBorderField,
          borderRadius: 8,
          paddingHorizontal: 12,
          fontSize: 16,
          color: theme.colorText,
        }}
      />
      {hasError ? (
        <Text accessibilityRole="alert" style={{ fontSize: 14, color: theme.colorErrorText }}>
          {error}
        </Text>
      ) : null}
    </View>
  );
}
