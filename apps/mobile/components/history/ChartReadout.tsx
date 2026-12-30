import { Text, View } from 'react-native';

import { useTheme } from '../../theme';
import { Button } from '../Button';

/**
 * The line under a chart that reads one date (#2991), with Earlier and Later to move it, each
 * disabled at its end. Shared by the weight chart and the measurement chart (#3284, #3353).
 */
export function ChartReadout({
  text,
  picked,
  count,
  noun,
  testID,
  onPick,
}: {
  text: string;
  /** The index of the date read out, of `count`. */
  picked: number;
  count: number;
  /** What a date holds, for the buttons' names: "weigh-in" gives "Earlier weigh-in". */
  noun: string;
  /** The readout line's test id, one per chart. */
  testID: string;
  onPick: (index: number) => void;
}) {
  const { theme } = useTheme();
  return (
    <>
      <View accessibilityLiveRegion="polite">
        <Text testID={testID} style={{ fontSize: 16, color: theme.colorText }}>
          {text}
        </Text>
      </View>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <View style={{ flex: 1 }}>
          <Button
            label="Earlier"
            variant="secondary"
            accessibilityLabel={`Earlier ${noun}`}
            disabled={picked === 0}
            onPress={() => onPick(picked - 1)}
          />
        </View>
        <View style={{ flex: 1 }}>
          <Button
            label="Later"
            variant="secondary"
            accessibilityLabel={`Later ${noun}`}
            disabled={picked === count - 1}
            onPress={() => onPick(picked + 1)}
          />
        </View>
      </View>
    </>
  );
}
