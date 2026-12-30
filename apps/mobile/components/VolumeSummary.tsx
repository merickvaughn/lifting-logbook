import type { VolumeRowOrder } from '@lifting-logbook/core';
import {
  VOLUME_VIEW,
  VOLUME_VIEW_LABEL,
  VOLUME_VIEWS,
  viewColumns,
  volumeTableView,
  type ProgramVolumeColumns,
  type VolumeTableViewRow,
} from '@lifting-logbook/view-models/volume';
import { useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { useTheme, type Theme } from '../theme';
import { SegmentedControl } from './SegmentedControl';

type Props = {
  /** What the sets are, such as "Weekly working sets"; the table's caption adds its view. */
  caption: string;
  /** The same sets counted per muscle group, and per movement pattern. */
  volume: ProgramVolumeColumns;
};

/**
 * Weekly working sets with a Muscles / Patterns control, the web's `VolumeSummary` on a phone
 * (#3241). The table is a row per muscle group or pattern, each read by a screen reader as one
 * line ("Chest, Sets / week: 9"), since a phone has no table role to read across.
 */
export function VolumeSummary({ caption, volume }: Props) {
  const { theme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const [view, setView] = useState<VolumeRowOrder>('muscle');
  const shown = VOLUME_VIEW[view];
  const table = volumeTableView(`${caption} ${shown.by}`, shown.rowHeader, view, viewColumns(volume, view));

  const line = (row: VolumeTableViewRow) => `${row.key}, ${row.cells.map((cell, i) => `${table.columns[i]}: ${cell}`).join('; ')}`;
  const renderRow = (row: VolumeTableViewRow) => (
    <View key={row.key} accessible accessibilityLabel={line(row)} style={styles.row}>
      <Text style={[styles.cell, styles.key]}>{row.key}</Text>
      {row.cells.map((cell, i) => (
        <Text key={i} style={[styles.cell, styles.number]}>
          {cell}
        </Text>
      ))}
    </View>
  );

  return (
    <View testID="volume-summary" style={styles.summary}>
      <SegmentedControl
        label={VOLUME_VIEW_LABEL}
        options={VOLUME_VIEWS}
        value={view}
        onChange={setView}
      />
      {table.empty !== null ? (
        <Text style={styles.text}>{table.empty}</Text>
      ) : (
        <View>
          <Text style={styles.caption}>{table.caption}</Text>
          {/* The headings say what each column is; a screen reader hears them in each row's line. */}
          <View importantForAccessibility="no-hide-descendants" accessibilityElementsHidden style={[styles.row, styles.head]}>
            <Text style={[styles.cell, styles.key, styles.headText]}>{table.rowHeader}</Text>
            {table.columns.map((label) => (
              <Text key={label} style={[styles.cell, styles.number, styles.headText]}>
                {label}
              </Text>
            ))}
          </View>
          {table.rows.map(renderRow)}
          {table.uncountedHeading !== null ? (
            <>
              <Text style={styles.uncountedHeading}>{table.uncountedHeading}</Text>
              {table.uncounted.map(renderRow)}
            </>
          ) : null}
        </View>
      )}
    </View>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    summary: { gap: 8 },
    text: { fontSize: 16, color: theme.colorText },
    caption: { fontSize: 14, color: theme.colorTextMuted, marginBottom: 4 },
    row: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: 4,
      paddingVertical: 6,
      borderBottomWidth: 1,
      borderColor: theme.colorBorder,
    },
    head: { borderColor: theme.colorBorderStrong },
    headText: { fontWeight: '600', color: theme.colorTextHeading },
    cell: { fontSize: 15, color: theme.colorText },
    // Near-equal shares, so a merged-weeks heading ("Weeks 3, 4") and the longest muscle name
    // ("Hamstrings") each stay on one line at 412 dp with Javorek's four columns, the most a
    // built-in program has. Checked on the emulator at font scale 1.0.
    key: { flex: 1.1 },
    number: { flex: 1, textAlign: 'right', fontVariant: ['tabular-nums'] },
    uncountedHeading: { marginTop: 8, fontSize: 14, fontWeight: '600', color: theme.colorTextMuted },
  });
}
