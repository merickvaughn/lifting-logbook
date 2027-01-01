import { mixLine, type RowModel } from '@lifting-logbook/view-models/supplements';
import { Pressable, Text, View } from 'react-native';

import { useTheme } from '../../theme';
import { TickBox } from './CheckRow';

/** A small rounded label after an item's name, the web's pill. */
export function Pill({ label, strong = false }: { label: string; strong?: boolean }) {
  const { theme } = useTheme();
  return (
    <View
      style={{
        paddingHorizontal: 8,
        paddingVertical: 2,
        borderRadius: 999,
        backgroundColor: strong ? theme.colorSuccessBg : theme.colorInfoBg,
      }}
    >
      <Text style={{ fontSize: 12, fontWeight: '600', color: strong ? theme.colorText : theme.colorTextMuted }}>{label.toUpperCase()}</Text>
    </View>
  );
}

/**
 * One item in a card, as the web page's row (#3305): the name and its pills, the dose with its
 * typical range and protein, then the mix line, the detail, the lifter's note and the advisory
 * lines. Tapping it opens the item's details.
 *
 * In Edit stack mode (#3306) `select` makes the row a tick box: tapping it ticks or clears it, and
 * a screen reader hears `select.label`. A pending row there also has `onStart`, a Start button.
 */
export function SupplementRow({
  row,
  onPress,
  select,
  onStart,
  startDisabled = false,
}: {
  row: RowModel;
  onPress: () => void;
  select?: { checked: boolean; label: string };
  onStart?: () => void;
  startDisabled?: boolean;
}) {
  const { theme } = useTheme();
  const muted = { fontSize: 14, color: theme.colorTextMuted } as const;
  const main = (
    <Pressable
      testID={`supplement-row-${row.key}`}
      accessibilityRole={select ? 'checkbox' : 'button'}
      {...(select ? { accessibilityLabel: select.label, accessibilityState: { checked: select.checked } } : { accessibilityHint: 'Opens its details' })}
      onPress={onPress}
      style={({ pressed }) => ({
        flex: 1,
        minHeight: 48,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        paddingVertical: 10,
        paddingHorizontal: 4,
        borderBottomWidth: 1,
        borderColor: theme.colorBorder,
        // A row with a note worth a look is marked along its left edge, as on the web.
        borderLeftWidth: row.advisories.length > 0 ? 3 : 0,
        borderLeftColor: theme.colorWarnBorder,
        backgroundColor: pressed ? theme.colorSurfaceAlt : 'transparent',
      })}
    >
      <View style={{ flex: 1, gap: 4 }}>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
          <Text style={{ fontSize: 16, fontWeight: '600', color: theme.colorText }}>{row.item.name}</Text>
          {row.also.length > 0 ? <Pill label={`also ${row.also.join(', ').toLowerCase()}`} /> : null}
          {!row.counted && row.item.status === 'active' ? <Pill label="unverified, not counted" /> : null}
        </View>
        <Text style={{ fontSize: 14, color: theme.colorText }}>
          {row.amount ?
            <>
              {row.amount}
              {row.range ? <Text style={muted}> (typical {row.range})</Text> : null}
            </>
          : <Text style={[muted, { fontStyle: 'italic' }]}>dose?</Text>}
          {row.protein ? <Text style={{ fontWeight: '600' }}>{`  ${row.protein}`}</Text> : null}
        </Text>
        {/* A mix says so and names its parts, so the lifter needn't open it to check (#2341). */}
        {row.item.parts ? <Text style={muted}>{mixLine(row.item)}</Text> : null}
        {row.detail ? <Text style={muted}>{row.detail}</Text> : null}
        {/* The lifter's own words, kept apart from the reference text above. */}
        {row.note ? <Text style={{ fontSize: 14, fontStyle: 'italic', color: theme.colorText }}>{row.note}</Text> : null}
        {row.advisories.map((a) => (
          <Text key={a.rule} style={{ fontSize: 14, color: theme.colorWarnText }}>
            • {a.line}
          </Text>
        ))}
      </View>
      {select ?
        <TickBox checked={select.checked} />
      : <Text importantForAccessibility="no" style={{ fontSize: 20, color: theme.colorTextMuted }}>
          ›
        </Text>
      }
    </Pressable>
  );
  if (!onStart) return main;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'stretch' }}>
      {main}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Start ${row.item.name}`}
        accessibilityState={{ disabled: startDisabled }}
        disabled={startDisabled}
        onPress={onStart}
        style={({ pressed }) => ({
          minWidth: 64,
          minHeight: 48,
          paddingHorizontal: 12,
          alignItems: 'center',
          justifyContent: 'center',
          borderBottomWidth: 1,
          borderColor: theme.colorBorder,
          backgroundColor: pressed ? theme.colorSurfaceAlt : 'transparent',
        })}
      >
        <Text style={{ fontSize: 16, fontWeight: '600', color: startDisabled ? theme.colorTextMuted : theme.colorAccentText }}>Start</Text>
      </Pressable>
    </View>
  );
}
