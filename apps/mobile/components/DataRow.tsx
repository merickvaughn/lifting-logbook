import { router } from 'expo-router';
import { Pressable, Text, View } from 'react-native';

import { useTheme } from '../theme';

/**
 * A label and its value on one line, divided from the next by a line along its bottom edge. A
 * screen reader hears it as one item, "label: value". A long value wraps on the right.
 */
export function DataRow({ label, value }: { label: string; value: string }) {
  const { theme } = useTheme();
  return (
    <View
      accessible
      accessibilityLabel={`${label}: ${value}`}
      style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 12, paddingVertical: 6, borderBottomWidth: 1, borderColor: theme.colorBorder }}
    >
      <Text style={{ fontSize: 16, color: theme.colorTextMuted }}>{label}</Text>
      <Text style={{ fontSize: 16, color: theme.colorText, fontWeight: '600', flexShrink: 1, textAlign: 'right' }}>{value}</Text>
    </View>
  );
}

/**
 * A section's heading, with a "?" that opens the glossary entry for `term` when one is given, as
 * the web's headings link their glossary entries.
 */
export function SectionHeading({ title, term }: { title: string; term?: { id: string; name: string } }) {
  const { theme } = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 8 }}>
      <Text accessibilityRole="header" style={{ fontSize: 18, fontWeight: '700', color: theme.colorTextHeading }}>
        {title}
      </Text>
      {term !== undefined && (
        // A compact button's look, but square: as a CompactButton the "?" was 37 dp wide, under the
        // 48 dp target (#3515's usability test).
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`What does “${term.name}” mean?`}
          onPress={() => router.push({ pathname: '/glossary', params: { term: term.id } })}
          style={({ pressed }) => ({
            minWidth: 48,
            minHeight: 48,
            alignItems: 'center',
            justifyContent: 'center',
            borderRadius: 8,
            borderWidth: 1,
            borderColor: theme.colorBorderStrong,
            backgroundColor: pressed ? theme.colorSurfaceAlt : theme.colorSurface,
          })}
        >
          <Text style={{ fontSize: 14, fontWeight: '600', color: theme.colorText }}>?</Text>
        </Pressable>
      )}
    </View>
  );
}
