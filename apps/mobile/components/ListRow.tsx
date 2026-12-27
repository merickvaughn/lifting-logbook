import { Pressable, Text, View } from 'react-native';

import { useTheme } from '../theme';

type Props = {
  label: string;
  /** A second, muted line under the label. */
  detail?: string;
  onPress: () => void;
};

/**
 * One tappable row of a list, at least 48 dp tall, with a chevron that says it opens another
 * screen. Rows are divided by a line along their bottom edge.
 */
export function ListRow({ label, detail, onPress }: Props) {
  const { theme } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={detail === undefined ? label : `${label}, ${detail}`}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: 48,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        paddingVertical: 12,
        paddingHorizontal: 4,
        borderBottomWidth: 1,
        borderColor: theme.colorBorder,
        backgroundColor: pressed ? theme.colorSurfaceAlt : 'transparent',
      })}
    >
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={{ fontSize: 16, color: theme.colorText }}>{label}</Text>
        {detail === undefined ? null : <Text style={{ fontSize: 14, color: theme.colorTextMuted }}>{detail}</Text>}
      </View>
      <Text importantForAccessibility="no" style={{ fontSize: 20, color: theme.colorTextMuted }}>
        ›
      </Text>
    </Pressable>
  );
}
