import type { ReactNode } from 'react';
import { Pressable, Text, View } from 'react-native';

import { useTheme } from '../../theme';

/** The drawn box of a tick row: 24 dp, filled with the accent and ticked when on. Not read out. */
export function TickBox({ checked }: { checked: boolean }) {
  const { theme } = useTheme();
  return (
    <View
      importantForAccessibility="no-hide-descendants"
      style={{
        width: 24,
        height: 24,
        borderRadius: 4,
        borderWidth: 2,
        borderColor: checked ? theme.colorAccentMark : theme.colorBorderStrong,
        backgroundColor: checked ? theme.colorAccent : 'transparent',
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      {checked ? <Text style={{ color: theme.colorOnAccent, fontSize: 16, fontWeight: '700' }}>✓</Text> : null}
    </View>
  );
}

/**
 * A row that ticks on and off, the web's labelled checkbox on a phone: at least 48 dp tall, the
 * box drawn beside its content and the state announced as checked (#3306). `label` is what a
 * screen reader hears; the content is what's drawn.
 */
export function CheckRow({
  label,
  checked,
  onPress,
  disabled = false,
  children,
}: {
  label: string;
  checked: boolean;
  onPress: () => void;
  disabled?: boolean;
  children: ReactNode;
}) {
  const { theme } = useTheme();
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityLabel={label}
      accessibilityState={{ checked, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: 48,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        paddingVertical: 8,
        paddingHorizontal: 4,
        backgroundColor: pressed ? theme.colorSurfaceAlt : 'transparent',
      })}
    >
      {/* The state is in the row's checked state; the tick itself isn't read out. */}
      <TickBox checked={checked} />
      <View style={{ flex: 1 }}>{children}</View>
    </Pressable>
  );
}
