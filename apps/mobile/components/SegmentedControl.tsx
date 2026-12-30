import { Pressable, Text, View } from 'react-native';

import { useTheme } from '../theme';

type Option<T extends string> = { value: T; label: string };

type Props<T extends string> = {
  /** What the control chooses, for a screen reader ("Chart range"). */
  label: string;
  options: readonly Option<T>[];
  value: T;
  onChange: (value: T) => void;
  /** No segment can be pressed, such as while a save is running; announced as disabled and dimmed. */
  disabled?: boolean;
};

/**
 * A row of mutually exclusive choices, the web's tab strip on a phone. Each segment is at least
 * 48 dp tall and is announced as a tab with its selected state. The chosen one is filled with the
 * accent; the others are outlined, so the choice doesn't rest on color alone.
 */
export function SegmentedControl<T extends string>({ label, options, value, onChange, disabled = false }: Props<T>) {
  const { theme } = useTheme();
  // Four or more segments go two to a row: four in one row leave each about 80 dp on a phone, so
  // "Measurements" broke mid-word (#3148).
  const columns = options.length > 3 ? 2 : options.length;
  return (
    <View
      accessibilityRole="tablist"
      accessibilityLabel={label}
      style={{
        flexDirection: 'row',
        flexWrap: 'wrap',
        borderWidth: 1,
        borderColor: theme.colorBorderStrong,
        borderRadius: 8,
        overflow: 'hidden',
      }}
    >
      {options.map((option, i) => {
        const selected = option.value === value;
        return (
          <Pressable
            key={option.value}
            accessibilityRole="tab"
            accessibilityLabel={option.label}
            accessibilityState={disabled ? { selected, disabled } : { selected }}
            onPress={() => onChange(option.value)}
            disabled={disabled || undefined}
            style={({ pressed }) => ({
              opacity: disabled ? 0.6 : 1,
              width: `${100 / columns}%`,
              // An odd last segment fills its row rather than leaving a gap.
              flexGrow: 1,
              minHeight: 48,
              paddingHorizontal: 8,
              alignItems: 'center',
              justifyContent: 'center',
              borderLeftWidth: i % columns === 0 ? 0 : 1,
              borderTopWidth: i < columns ? 0 : 1,
              borderColor: theme.colorBorderStrong,
              backgroundColor: selected ? (pressed ? theme.colorAccentHover : theme.colorAccent) : pressed ? theme.colorSurfaceAlt : 'transparent',
            })}
          >
            <Text
              style={{
                fontSize: 14,
                fontWeight: selected ? '700' : '600',
                textAlign: 'center',
                color: selected ? theme.colorOnAccent : theme.colorText,
              }}
            >
              {option.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}
