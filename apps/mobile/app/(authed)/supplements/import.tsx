import {
  applyImportReview,
  defaultDecisions,
  defaultFileDecisions,
  fileImportBody,
  fileImportConflict,
  localToday,
  mapSupplementSheet,
  readSupplementFile,
} from '@lifting-logbook/core';
import type { FileImportDecision, ImportDecision, SupplementExportColumn, SupplementFileRow, SupplementImportCandidate } from '@lifting-logbook/core';
import type { SupplementSheetTab } from '@lifting-logbook/types';
import {
  DelimitedTextError,
  FILE_TOO_LARGE,
  MAX_IMPORT_FILE_BYTES,
  SHEET_READ_FAILED,
  decideSheetRow,
  fileChoiceOf,
  fileChoiceOptions,
  fileDecisionOf,
  fileImportCount,
  fileImportLabel,
  fileReviewHint,
  fileRowDosage,
  fileRowMatchText,
  fileRowValues,
  importDoneText,
  importFailure,
  importMayHaveSaved,
  importSaveFailure,
  parseDelimitedText,
  rowCount,
  sheetDecisionOptions,
  sheetImportCount,
  sheetImportLabel,
  sheetRowDuplicate,
  sheetRowLine,
  type Stack as SupplementStack,
} from '@lifting-logbook/view-models/supplements';
import * as DocumentPicker from 'expo-document-picker';
import { File } from 'expo-file-system';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useState, type ReactNode } from 'react';
import { Text, View } from 'react-native';

import { useApiClient } from '../../../api';
import { Button } from '../../../components/Button';
import { Card } from '../../../components/Card';
import { ChoiceSheet } from '../../../components/ChoiceSheet';
import { ErrorText } from '../../../components/ErrorText';
import { LoadState } from '../../../components/LoadState';
import { Screen } from '../../../components/Screen';
import { TextField } from '../../../components/TextField';
import { CSV_TYPES } from '../../../components/import/SourceStep';
import { logSupplementError } from '../../../lib/logSupplementError';
import { supplementsChanged } from '../../../lib/supplementsChanged';
import { useSingleFlight } from '../../../lib/useSingleFlight';
import { useStayWhileWriting } from '../../../lib/useStayWhileWriting';
import { useSupplements } from '../../../lib/useSupplements';
import { useTheme } from '../../../theme';

type Step =
  | { kind: 'source' }
  | { kind: 'link' }
  | { kind: 'tab'; tabs: SupplementSheetTab[] }
  | { kind: 'review'; tabs: SupplementSheetTab[]; tab: string; rows: SupplementImportCandidate[] }
  | { kind: 'file' }
  | { kind: 'fileReview'; source: string; columns: SupplementExportColumn[]; rows: SupplementFileRow[] };

/**
 * Supplements → Import (#3307), the web's Import dialog as a screen: from a Google Sheet (paste a
 * link, pick the tab, review each row) or from a CSV file chosen on the phone or a pasted copy, as
 * Export writes them (review each row: update the item it names, add it, or skip it). The rows are
 * read and reviewed with the web's rules, and saved by the same request. Back keeps what was entered.
 */
export default function ImportScreen() {
  const { scheme } = useTheme();
  const state = useSupplements({ listen: false });
  return (
    <Screen testID="supplement-import-screen" align={state.status === 'loaded' ? 'start' : 'center'}>
      <Stack.Screen options={{ title: 'Import', gestureEnabled: false }} />
      {state.status === 'loaded' ?
        <ImportSteps stack={state.stack} />
      : <LoadState
          status={state.status}
          loadingLabel="Loading your supplements"
          errorMessage="Couldn’t load your supplements. Try again in a moment."
          onRetry={state.reload}
        />
      }
      <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
    </Screen>
  );
}

/** Deletes the picker's copy in the app's cache once it's been read, or turned away. */
function dropCopy(file: File) {
  try {
    if (file.exists) file.delete();
  } catch (err) {
    logSupplementError('importDropCopy', err);
  }
}

function ImportSteps({ stack }: { stack: SupplementStack }) {
  const { theme } = useTheme();
  const client = useApiClient();
  const { busy, run: runOnce } = useSingleFlight();
  const [step, setStep] = useState<Step>({ kind: 'source' });
  const [url, setUrl] = useState('');
  const [pasted, setPasted] = useState('');
  const [decisions, setDecisions] = useState<ImportDecision[]>([]);
  const [fileDecisions, setFileDecisions] = useState<FileImportDecision[]>([]);
  const [error, setError] = useState<string>();
  // An import whose answer was lost may have saved, so Import stays off: sending again could add the rows twice.
  const [lost, setLost] = useState(false);
  const { run, leave } = useStayWhileWriting(runOnce, busy, 'Still reading or importing. Leaving now would hide how it went.');
  const muted = { fontSize: 14, color: theme.colorTextMuted } as const;

  const go = (next: Step) => {
    setError(undefined);
    setStep(next);
  };

  const load = () => {
    setError(undefined);
    void run(async () => {
      try {
        const { tabs } = await client.fetchSupplementSheet(url.trim());
        go({ kind: 'tab', tabs });
      } catch (err) {
        logSupplementError('importFetch', err);
        setError(importFailure(err, SHEET_READ_FAILED));
      }
    });
  };

  const pick = (tabs: SupplementSheetTab[], tab: SupplementSheetTab) => {
    const rows = mapSupplementSheet(tab, stack.items);
    if (rows.length === 0) return setError(`“${tab.name}” has no Compound column with rows. Pick another tab.`);
    setDecisions(defaultDecisions(rows));
    go({ kind: 'review', tabs, tab: tab.name, rows });
  };

  /** Reads the file's or the pasted text's rows, and goes to the review. Nothing is sent yet. */
  const readText = (text: string, source: string) => {
    let read;
    try {
      read = readSupplementFile(parseDelimitedText(text), stack);
    } catch (err) {
      if (err instanceof DelimitedTextError) return setError(`Couldn’t read ${source}. ${err.message}`);
      // Not the file's fault: a reader bug, so it's reported.
      logSupplementError('importReadText', err, { length: text.length });
      return setError(`Couldn’t read ${source}.`);
    }
    if (!read.ok) return setError(read.error);
    setFileDecisions(defaultFileDecisions(read.rows));
    go({ kind: 'fileReview', source, columns: read.columns, rows: read.rows });
  };

  // One picker at a time: a second tap while it opens would open another.
  const chooseFile = () =>
    void run(async () => {
      setError(undefined);
      let asset: DocumentPicker.DocumentPickerAsset | undefined;
      try {
        // A copy in the app's cache: the provider's own URI can stop being readable once the picker closes.
        const result = await DocumentPicker.getDocumentAsync({ type: CSV_TYPES, copyToCacheDirectory: true, multiple: false });
        asset = result.canceled ? undefined : result.assets[0];
      } catch (err) {
        logSupplementError('importPickFile', err);
        return setError('Couldn’t open the file picker. Try again.');
      }
      if (!asset) return;
      const file = new File(asset.uri);
      try {
        // Some providers don't report a size, so the copy on disk is measured before it's read into memory.
        if ((asset.size ?? file.size) > MAX_IMPORT_FILE_BYTES) return setError(FILE_TOO_LARGE);
        let text: string;
        try {
          text = await file.text();
        } catch (err) {
          logSupplementError('importReadFile', err, { size: asset.size ?? -1 });
          return setError('Couldn’t open that file. Try choosing it again.');
        }
        // A second guard on what was read (a character is at least a byte).
        if (text.length > MAX_IMPORT_FILE_BYTES) return setError(FILE_TOO_LARGE);
        readText(text, asset.name);
      } finally {
        dropCopy(file);
      }
    });

  /**
   * Runs `send`, which calls `sending` just before its request, then goes back to the list, which
   * says what was imported. A failure before the request saved nothing; one after may have.
   */
  const save = (
    op: string,
    ctx: Record<string, number>,
    send: (sending: (updates: number) => void) => Promise<{ added: number; updated: number }>,
  ) => {
    setError(undefined);
    void run(async () => {
      let sent = false;
      let updating = false;
      let done: { added: number; updated: number };
      try {
        done = await send((updates) => {
          sent = true;
          updating = updates > 0;
        });
      } catch (err) {
        logSupplementError(op, err, ctx);
        setError(importSaveFailure(err, sent, updating));
        // A lost answer can hide an import that went through: the list reads the stack again.
        if (importMayHaveSaved(err, sent)) {
          setLost(true);
          supplementsChanged();
        }
        return;
      }
      supplementsChanged(importDoneText(done.added, done.updated));
      leave();
    });
  };

  const commit = (tab: string, rows: SupplementImportCandidate[]) => {
    const reviewed = applyImportReview(rows, decisions);
    const skipped = decisions.filter((d) => d === 'skip').length;
    save('import', { rows: rows.length, imported: reviewed.length }, async (sending) => {
      sending(0);
      await client.importSupplements({ source: tab, rows: reviewed, skipped }, localToday());
      return { added: reviewed.length, updated: 0 };
    });
  };

  const commitFile = (source: string, rows: SupplementFileRow[]) => {
    const updates = fileDecisions.filter((d) => d === 'update').length;
    // The body is built inside the save, so a failure building it is reported like a failed request.
    save('importFile', { rows: rows.length, decisions: fileDecisions.length, updates }, async (sending) => {
      const body = fileImportBody(rows, fileDecisions, source);
      sending((body.updates ?? []).length);
      await client.importSupplements(body, localToday());
      return { added: body.rows.length, updated: (body.updates ?? []).length };
    });
  };

  const heading = (text: string) => (
    <Text accessibilityRole="header" style={{ fontSize: 18, fontWeight: '600', color: theme.colorTextHeading }}>
      {text}
    </Text>
  );
  const back = (to: Step) => <Button label="Back" variant="secondary" disabled={busy} onPress={() => go(to)} />;
  const line = (text: string, nativeID?: string) => (
    <Text nativeID={nativeID} style={muted}>
      {text}
    </Text>
  );

  let body: ReactNode;
  // Back comes after the error, so a failed Import shows its message right under the button.
  let backTo: Step | undefined;
  if (step.kind === 'source') {
    body = (
      <>
        {heading('Where from?')}
        <Button label="From Google Sheets" variant="secondary" onPress={() => go({ kind: 'link' })} />
        <Button label="From a CSV file or pasted copy" variant="secondary" onPress={() => go({ kind: 'file' })} />
        {line('A CSV file or copy is read the way Export writes it, so an exported list comes back as it was.')}
      </>
    );
  } else if (step.kind === 'link') {
    body = (
      <>
        {heading('Paste a link')}
        <TextField
          label="Google Sheets link"
          value={url}
          onChangeText={setUrl}
          placeholder="https://docs.google.com/spreadsheets/d/…"
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
        />
        <Button label={busy ? 'Reading…' : 'Read sheet'} disabled={busy || url.trim() === ''} onPress={load} />
      </>
    );
    backTo = { kind: 'source' };
  } else if (step.kind === 'tab') {
    body = (
      <>
        {heading('Pick a tab')}
        {step.tabs.length === 0 ?
          line('That sheet has no tabs with rows.')
        : step.tabs.map((t) => {
            if (t.skipReason !== null) {
              return (
                <Text key={t.name} style={{ fontSize: 16, color: theme.colorText }}>
                  {t.name} <Text style={muted}>Not importable: {t.skipReason}</Text>
                </Text>
              );
            }
            const rows = rowCount(mapSupplementSheet(t).length);
            return (
              <View key={t.name} style={{ gap: 4 }}>
                <Button label={t.name} variant="secondary" accessibilityLabel={`${t.name}, ${rows}`} onPress={() => pick(step.tabs, t)} />
                {line(rows)}
              </View>
            );
          })
        }
      </>
    );
    backTo = { kind: 'link' };
  } else if (step.kind === 'review') {
    const importing = sheetImportCount(step.rows, decisions);
    body = (
      <>
        {heading('Review rows')}
        {line(`From “${step.tab}”. Mark each row Active, Pending or Skip.`)}
        {step.rows.map((r, i) => {
          const dup = sheetRowDuplicate(step.rows, decisions, i);
          return (
            <Card key={r.index} testID={`import-row-${i}`}>
              <Text style={{ fontSize: 16, color: theme.colorText }}>
                <Text style={muted}>Row {r.sheetRow} </Text>
                <Text style={{ fontWeight: '700' }}>{r.name}</Text>
              </Text>
              {line(sheetRowLine(r))}
              {r.inStack ? line('Already in your stack.') : null}
              {dup ? line(dup.text) : null}
              <ChoiceSheet
                label={`${r.name} (row ${r.sheetRow})`}
                // A merge into a skipped row can't be chosen; the web shows it greyed out.
                options={sheetDecisionOptions(step.rows, decisions, i).filter((o) => !o.disabled)}
                value={decisions[i] ?? 'active'}
                disabled={busy}
                onChange={(v) => {
                  const d = (['active', 'pending', 'skip', 'merge'] as const).find((x) => x === v) ?? 'active';
                  setDecisions((prev) => decideSheetRow(prev, step.rows, i, d));
                }}
              />
            </Card>
          );
        })}
        <Button
          label={busy ? 'Importing…' : sheetImportLabel(importing)}
          disabled={busy || lost || importing === 0}
          onPress={() => commit(step.tab, step.rows)}
        />
      </>
    );
    backTo = { kind: 'tab', tabs: step.tabs };
  } else if (step.kind === 'file') {
    body = (
      <>
        {heading('Choose a file or paste')}
        <Button label="Choose a CSV file" variant="secondary" disabled={busy} onPress={chooseFile} />
        <TextField
          label="Or paste rows copied from a spreadsheet, or CSV text"
          value={pasted}
          onChangeText={setPasted}
          multiline
          autoCapitalize="none"
          autoCorrect={false}
          numberOfLines={5}
          textAlignVertical="top"
        />
        <Button label="Read pasted copy" disabled={pasted.trim() === ''} onPress={() => readText(pasted, 'the pasted copy')} />
      </>
    );
    backTo = { kind: 'source' };
  } else {
    const fileCount = fileImportCount(step.rows, fileDecisions);
    const conflict = fileImportConflict(step.rows, fileDecisions);
    body = (
      <>
        {heading('Review rows')}
        {line(fileReviewHint(step.source, step.columns))}
        {step.rows.map((r, i) => {
          const values = fileRowValues(r);
          const options = fileChoiceOptions(r);
          return (
            <Card key={r.index} testID={`file-row-${i}`}>
              <Text style={{ fontSize: 16, color: theme.colorText }}>
                <Text style={muted}>Line {r.fileRow} </Text>
                <Text style={{ fontWeight: '700' }}>{r.name}</Text>
              </Text>
              {line(fileRowDosage(r, stack.dayTypes))}
              {values ? line(values) : null}
              {line(fileRowMatchText(r))}
              {r.problems.map((p) => (
                <Text key={p} style={{ fontSize: 14, color: theme.colorErrorText }}>
                  • {p}
                </Text>
              ))}
              <ChoiceSheet
                label={`${r.name} (line ${r.fileRow})`}
                options={options}
                value={fileChoiceOf(r, fileDecisions[i] ?? 'skip')}
                disabled={busy}
                onChange={(v) => {
                  const choice = options.find((o) => o.value === v)?.value ?? 'skip';
                  setFileDecisions((prev) => prev.map((x, j) => (j !== i ? x : fileDecisionOf(r, choice))));
                }}
              />
            </Card>
          );
        })}
        {conflict === undefined ? null : (
          <Text accessibilityLiveRegion="polite" style={{ fontSize: 14, color: theme.colorText }}>
            {conflict}
          </Text>
        )}
        <Button
          label={busy ? 'Importing…' : fileImportLabel(fileCount)}
          disabled={busy || lost || fileCount === 0 || conflict !== undefined}
          onPress={() => commitFile(step.source, step.rows)}
        />
      </>
    );
    backTo = { kind: 'file' };
  }

  return (
    <View style={{ gap: 16 }}>
      <Text style={muted}>Add or update items from a Google Sheet or a CSV file.</Text>
      {body}
      <ErrorText text={error} />
      {backTo && back(backTo)}
    </View>
  );
}
