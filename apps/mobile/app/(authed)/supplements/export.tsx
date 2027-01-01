import { DEFAULT_EXPORT_COLUMNS, EXPORT_HEADER, SUPPLEMENT_EXPORT_COLUMNS, localToday, supplementExportRows, toReadableText, toTsv } from '@lifting-logbook/core';
import type { SupplementExportColumn } from '@lifting-logbook/core';
import {
  exportCsvText,
  exportFileName,
  exportPreviewText,
  itemCount,
  orderedExportColumns,
  unfilledExportColumns,
  unfilledNote,
  type Stack as SupplementStack,
} from '@lifting-logbook/view-models/supplements';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useMemo, useState } from 'react';
import { Share, Text, View } from 'react-native';

import { Button } from '../../../components/Button';
import { CompactButton } from '../../../components/CompactButton';
import { ErrorText } from '../../../components/ErrorText';
import { LoadState } from '../../../components/LoadState';
import { Screen } from '../../../components/Screen';
import { CheckRow } from '../../../components/supplements/CheckRow';
import { readExportColumns, writeExportColumns } from '../../../lib/exportColumns';
import { logSupplementError } from '../../../lib/logSupplementError';
import { SharingUnavailableError, shareTextFile } from '../../../lib/shareFile';
import { useSupplements } from '../../../lib/useSupplements';
import { useSingleFlight } from '../../../lib/useSingleFlight';
import { useTheme } from '../../../theme';

const TITLE = 'Export your supplements';

/** What a CSV the phone can't share says, naming the two ways that still work. */
export const CANT_SHARE_FILES = 'This phone can’t share files, so the CSV wasn’t saved. Share as text or for a spreadsheet instead.';

/**
 * Supplements → Export (#3307), the web's Export dialog as a screen: pick the columns, then hand
 * the web's CSV file (same name and contents) to the share sheet, or share the list as a copy for
 * a spreadsheet (tab-separated) or as readable text. The share sheet's Copy puts either on the
 * clipboard, which is what the web's Copy buttons do. The columns are remembered on this phone.
 */
export default function ExportScreen() {
  const { scheme } = useTheme();
  const state = useSupplements({ listen: false });
  const [columns, setColumns] = useState<SupplementExportColumn[] | undefined>();
  useEffect(() => {
    let live = true;
    void readExportColumns().then((c) => live && setColumns(c));
    return () => {
      live = false;
    };
  }, []);
  const ready = state.status === 'loaded' && columns !== undefined;
  return (
    <Screen testID="supplement-export-screen" align={ready ? 'start' : 'center'}>
      <Stack.Screen options={{ title: 'Export' }} />
      {state.status === 'loaded' && columns !== undefined ?
        <ExportForm stack={state.stack} columns={columns} onColumns={setColumns} />
      : <LoadState
          status={state.status === 'error' ? 'error' : 'loading'}
          loadingLabel="Loading your supplements"
          errorMessage="Couldn’t load your supplements. Try again in a moment."
          onRetry={state.reload}
        />
      }
      <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
    </Screen>
  );
}

function ExportForm({
  stack,
  columns,
  onColumns,
}: {
  stack: SupplementStack;
  columns: SupplementExportColumn[];
  onColumns: (columns: SupplementExportColumn[]) => void;
}) {
  const { theme } = useTheme();
  const [error, setError] = useState<string | undefined>();
  // One share at a time: a second tap while the share sheet opens would open it twice.
  const { busy, run } = useSingleFlight();
  const count = stack.items.length;
  const none = columns.length === 0;
  // Each builds the export, so once per change of list or columns, not on every render.
  const unfilled = useMemo(() => unfilledExportColumns(stack, columns), [stack, columns]);
  const preview = useMemo(() => (count === 0 ? '' : exportPreviewText(stack, columns)), [stack, columns, count]);
  const muted = { fontSize: 14, color: theme.colorTextMuted } as const;

  const choose = (next: readonly SupplementExportColumn[]) => {
    const ordered = orderedExportColumns(next);
    onColumns(ordered);
    writeExportColumns(ordered);
  };

  const shareCsv = () =>
    void run(async () => {
      setError(undefined);
      try {
        await shareTextFile(exportCsvText(stack, columns), exportFileName(localToday()), 'text/csv', TITLE);
      } catch (err) {
        if (err instanceof SharingUnavailableError) return setError(CANT_SHARE_FILES);
        logSupplementError('exportShareFile', err, { columns: columns.length });
        setError('Couldn’t make the CSV file. Try again, or share the list as text.');
      }
    });

  const shareText = (text: () => string, format: string) =>
    void run(async () => {
      setError(undefined);
      try {
        await Share.share({ message: text(), title: TITLE }, { dialogTitle: TITLE });
      } catch (err) {
        logSupplementError('exportShareText', err, { format, columns: columns.length });
        setError('Couldn’t open the share sheet. Try again.');
      }
    });

  return (
    <View style={{ gap: 16 }}>
      <Text accessibilityRole="header" style={{ fontSize: 22, fontWeight: '700', color: theme.colorTextHeading }}>
        {TITLE}
      </Text>
      <Text style={muted}>{itemCount(count)}, one row each.</Text>
      <View style={{ gap: 4 }}>
        <Text accessibilityRole="header" style={{ fontSize: 18, fontWeight: '600', color: theme.colorTextHeading }}>
          Columns
        </Text>
        <Text style={muted}>Each button below uses these; remembered on this phone.</Text>
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        <CompactButton label="Tick all" onPress={() => choose(SUPPLEMENT_EXPORT_COLUMNS)} />
        <CompactButton label="Back to the usual 8" onPress={() => choose(DEFAULT_EXPORT_COLUMNS)} />
      </View>
      <View>
        {SUPPLEMENT_EXPORT_COLUMNS.map((c) => {
          const checked = columns.includes(c);
          return (
            <CheckRow
              key={c}
              label={EXPORT_HEADER[c]}
              checked={checked}
              onPress={() => choose(checked ? columns.filter((x) => x !== c) : [...columns, c])}
            >
              <Text style={{ fontSize: 16, color: theme.colorText }}>{EXPORT_HEADER[c]}</Text>
            </CheckRow>
          );
        })}
      </View>
      {none ?
        <Text style={muted}>Tick at least one column.</Text>
      : <View style={{ gap: 8 }}>
          <Text style={{ fontSize: 14, fontWeight: '600', color: theme.colorText }}>
            Preview: the item that fills the most of these columns, as Share as text writes it
          </Text>
          {count === 0 ?
            <Text style={muted}>Nothing to preview: the list is empty.</Text>
          : <>
              {/* The same function as Share as text, given one item, so the two can't differ (#2246). */}
              <View
                testID="supplement-export-preview"
                style={{ borderWidth: 1, borderColor: theme.colorBorderStrong, borderRadius: 8, padding: 12, backgroundColor: theme.colorSurfaceAlt }}
              >
                <Text style={{ fontSize: 14, color: theme.colorText }}>{preview}</Text>
              </View>
              {unfilled.length > 0 ?
                <Text style={muted}>{unfilledNote(unfilled, 'Share as text', 'the CSV file and the spreadsheet copy')}</Text>
              : null}
            </>
          }
        </View>
      }
      <Button label="Share CSV file" disabled={none || busy} onPress={shareCsv} />
      <Button
        label="Share for a spreadsheet"
        variant="secondary"
        disabled={none || busy}
        onPress={() => shareText(() => toTsv(supplementExportRows(stack, columns)), 'spreadsheet')}
      />
      <Button
        label="Share as text"
        variant="secondary"
        disabled={none || busy}
        onPress={() => shareText(() => toReadableText(stack, columns), 'text')}
      />
      <ErrorText text={error} />
    </View>
  );
}
