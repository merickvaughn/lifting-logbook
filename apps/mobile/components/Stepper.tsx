import { Pressable, Text, View } from 'react-native';

import { useTheme } from '../theme';

type Props = {
  /** What the number is, for a screen reader: "Extra sets per day". */
  name: string;
  value: number;
  step?: number;
  min?: number;
  max: number;
  /** How the value reads: "45 min". The plain number when absent. */
  format?: (value: number) => string;
  onChange: (value: number) => void;
};

/**
 * A number changed by a step either way, the web's `Stepper` on a phone (#3377): a minus and a plus
 * button, each 48 dp, with the value between them. A screen reader hears "Decrease Rest time", then
 * "Rest time: 1:30", then "Increase Rest time". At its bounds the button that would pass them is
 * disabled.
 */
export function Stepper({ name, value, step = 1, min = 0, max, format = String, onChange }: Props) {
  const { theme } = useTheme();
  // A step from a value off the grid lands back on it, and never past a bound.
  const to = (next: number) => Math.min(max, Math.max(min, Math.round(next * 1000) / 1000));
  const button = (label: string, symbol: string, disabled: boolean, next: number) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={() => onChange(to(next))}
      style={({ pressed }) => ({
        width: 48,
        height: 48,
        alignItems: 'center',
        justifyContent: 'center',
        borderWidth: 1,
        borderRadius: 8,
        borderColor: theme.colorBorderStrong,
        backgroundColor: pressed ? theme.colorSurfaceAlt : 'transparent',
      })}
    >
      <Text style={{ fontSize: 20, fontWeight: '700', color: disabled ? theme.colorTextMuted : theme.colorText }}>{symbol}</Text>
    </Pressable>
  );
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      {button(`Decrease ${name}`, '−', value <= min, value - step)}
      <Text
        accessibilityLabel={`${name}: ${format(value)}`}
        style={{ minWidth: 64, textAlign: 'center', fontSize: 16, fontWeight: '600', color: theme.colorText }}
      >
        {format(value)}
      </Text>
      {button(`Increase ${name}`, '+', value >= max, value + step)}
    </View>
  );
}
