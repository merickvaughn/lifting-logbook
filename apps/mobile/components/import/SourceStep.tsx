import { importTargetLabel } from '@lifting-logbook/view-models/import';
import * as DocumentPicker from 'expo-document-picker';
import { router } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';

import type { MobileImportWizard } from '../../lib/useImportWizard';
import { Button } from '../Button';
import { ChoiceSheet } from '../ChoiceSheet';
import { TextField } from '../TextField';
import { Hint, Note, NoteText, RadioRow, StepTitle } from './parts';
import { SheetTabs } from './SheetTabs';

/**
 * The types a CSV can come with on Android: providers name it differently, and a file saved by a
 * spreadsheet app can be `text/plain` or Excel's. The server reads the contents, not the type.
 */
export const CSV_TYPES = ['text/csv', 'text/comma-separated-values', 'application/csv', 'text/plain', 'application/vnd.ms-excel'];

/** Choosing the program, and the CSV or Google Sheet to import into it, as the web's Source step (#3281, #3291). */
export function SourceStep({ w }: { w: MobileImportWizard }) {
  const { state, dispatch, props, source } = w;
  const { programs, programsLoadFailed, onRetryLoad } = props;
  const [pickError, setPickError] = useState<string | null>(null);

  async function pick() {
    setPickError(null);
    try {
      // A copy in the app's cache: the provider's own URI can stop being readable once the picker closes.
      const result = await DocumentPicker.getDocumentAsync({ type: CSV_TYPES, copyToCacheDirectory: true, multiple: false });
      const asset = result.canceled ? undefined : result.assets[0];
      if (!asset) return;
      dispatch({ type: 'set', patch: { file: { uri: asset.uri, name: asset.name, type: asset.mimeType ?? 'text/csv' } } });
    } catch (e) {
      console.warn('[import] getDocumentAsync failed', e);
      setPickError('The file couldn’t be opened. Try again, or pick another file.');
    }
  }

  return (
    <View style={{ gap: 16 }}>
      {state.sourceMode === 'sheet' ? (
        <>
          <StepTitle>Choose a sheet and program</StepTitle>
          <Hint>Paste a Google Sheets link. We’ll list its tabs and figure out what each one holds.</Hint>
        </>
      ) : (
        <>
          <StepTitle>Choose a file and program</StepTitle>
          <Hint>Pick any CSV — lift history, training maxes, strength goals, or a program. We’ll figure out what it is.</Hint>
        </>
      )}
      {programsLoadFailed ? (
        <Note tone="warn" testID="import-programs-failed">
          <NoteText tone="warn">We couldn’t load all of your programs, so this list may be incomplete.</NoteText>
          <Button label="Retry" variant="secondary" disabled={state.busy} onPress={onRetryLoad} />
        </Note>
      ) : null}
      {programs.length === 0 ? (
        programsLoadFailed ? null : (
          // Analyze stays off with no program to import into, so say why (#1964).
          <Note>
            <NoteText>
              Analyze needs a program to import into, and you don’t have one yet. Choose one on Programs, then come back here.
            </NoteText>
            <Button label="Open Programs" variant="secondary" onPress={() => router.push('/programs')} />
          </Note>
        )
      ) : (
        <ChoiceSheet
          label="Program"
          options={programs.map((p) => ({ value: p.id, label: importTargetLabel(p) }))}
          value={state.programId}
          onChange={source.selectProgram}
        />
      )}
      <RadioRow
        label="Import from"
        options={[
          { value: 'file', label: 'Upload a CSV' },
          { value: 'sheet', label: 'Google Sheets' },
        ]}
        value={state.sourceMode}
        onChange={(mode) => dispatch({ type: 'sourceModeSet', mode })}
      />
      {state.sourceMode === 'file' ? (
        <View style={{ gap: 8 }}>
          <Button
            label={state.file ? 'Choose another file' : 'Choose a CSV file'}
            variant={state.file ? 'secondary' : 'primary'}
            disabled={state.busy}
            onPress={() => void pick()}
          />
          {state.file ? (
            <Hint>{`File: ${state.file.name}`}</Hint>
          ) : null}
          {pickError ? <Note tone="error" alert>{pickError}</Note> : null}
        </View>
      ) : (
        <View style={{ gap: 8 }}>
          <TextField
            label="Google Sheets link"
            value={state.sheetUrl}
            editable={!state.busy}
            onChangeText={(url) => dispatch({ type: 'sheetUrlChanged', url })}
            placeholder="https://docs.google.com/spreadsheets/d/…"
            keyboardType="url"
            autoCapitalize="none"
            autoCorrect={false}
          />
          <Hint>
            The sheet must be shared as “Anyone with the link” (Viewer) so we can read it. Anyone holding the link can then view it — you can turn sharing back off after importing.
          </Hint>
        </View>
      )}
      {state.sourceMode === 'sheet' && state.sheetTabs ? <SheetTabs w={w} /> : null}
      {/* Where an import is taken back, so a lifter who imported by mistake finds it (#3276). */}
      <Note testID="import-undo-note">
        <NoteText>
          Imported something by mistake? The import’s last step offers Undo. Later, undo lift history from History → Macrocycles, and training maxes from Settings → Training Maxes.
        </NoteText>
        <Button
          label="Open Macrocycles"
          variant="secondary"
          onPress={() => router.push({ pathname: '/history', params: { tab: 'macrocycles' } })}
        />
        <Button label="Open Training Maxes" variant="secondary" onPress={() => router.push('/settings/training-maxes')} />
      </Note>
      {state.error ? <Note tone="error" alert>{state.error}</Note> : null}
    </View>
  );
}
