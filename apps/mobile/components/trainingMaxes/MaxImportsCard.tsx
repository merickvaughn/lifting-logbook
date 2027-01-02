import { localToday } from '@lifting-logbook/core';
import type { TrainingMaxImportBatchSummary } from '@lifting-logbook/types';
import { undoSummary } from '@lifting-logbook/view-models/importUndo';
import { trainingMaxImportLabel, type CustomLiftName } from '@lifting-logbook/view-models/trainingMaxes';
import { useState } from 'react';
import { Alert, Text, View } from 'react-native';

import { useApiClient } from '../../api';
import { useTheme } from '../../theme';
import { Button } from '../Button';
import { Card } from '../Card';
import { SectionHeading } from './SectionHeading';

type Props = {
  /** `null`: the list couldn't be read, so no Undo is offered. */
  imports: TrainingMaxImportBatchSummary[] | null;
  /** The program's name, which labels each import (#3302). */
  programName: string;
  /** Names a custom lift an import changed, which it stores by id. */
  customLifts: readonly CustomLiftName[];
  /** After an undo, so the maxes it put back are read again. */
  onUndone: () => void;
};

/**
 * The program's training-maxes imports, newest first, each with **Undo import** (#1405), asked
 * first. Each names its program and lifts, with its time in the phone's local time (#3302, #3461).
 * One undo runs at a time; its outcome stays under the heading.
 */
export function MaxImportsCard({ imports, programName, customLifts, onUndone }: Props) {
  const { theme } = useTheme();
  const client = useApiClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ id: string; message: string } | null>(null);
  const [result, setResult] = useState<string | null>(null);

  if (imports !== null && imports.length === 0 && result === null) return null;

  async function undo(batch: TrainingMaxImportBatchSummary) {
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      setResult(undoSummary(await client.undoImport(batch.program, batch.id, localToday())));
      onUndone();
    } catch (e) {
      setError({ id: batch.id, message: e instanceof Error ? e.message : 'Undo failed' });
    } finally {
      setBusy(false);
    }
  }

  function confirm(batch: TrainingMaxImportBatchSummary) {
    const { what, when } = trainingMaxImportLabel(batch, programName, customLifts);
    Alert.alert('Undo this import?', `${what}, imported ${when}. A max edited since the import is left as it is.`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Undo import', style: 'destructive', onPress: () => void undo(batch) },
    ]);
  }

  return (
    <Card testID="max-imports-card">
      <SectionHeading>Imported training maxes</SectionHeading>
      {imports === null ? (
        <Text accessibilityRole="alert" style={{ fontSize: 14, color: theme.colorText }}>
          Undoing a training-max import isn’t available right now. Come back to this screen in a moment to try again.
        </Text>
      ) : (
        <Text style={{ fontSize: 14, color: theme.colorText }}>
          Newest first. Undo an import to put back the maxes it changed. A max edited since the import is left as it is.
        </Text>
      )}
      <View accessibilityLiveRegion="polite">
        {result !== null ? <Text style={{ fontSize: 14, color: theme.colorText }}>{result}</Text> : null}
      </View>
      {(imports ?? []).map((batch) => {
        const label = trainingMaxImportLabel(batch, programName, customLifts);
        return (
          <View key={batch.id} style={{ gap: 8 }}>
            <View>
              <Text style={{ fontSize: 16, color: theme.colorText }}>{label.what}</Text>
              <Text style={{ fontSize: 14, color: theme.colorTextMuted }}>{label.when}</Text>
            </View>
            <Button
              label={busy ? 'Undoing…' : 'Undo import'}
              variant="secondary"
              disabled={busy}
              accessibilityLabel={label.undoLabel}
              onPress={() => confirm(batch)}
            />
            {error?.id === batch.id ? (
              <Text accessibilityRole="alert" style={{ fontSize: 14, color: theme.colorErrorText }}>
                {error.message}
              </Text>
            ) : null}
          </View>
        );
      })}
    </Card>
  );
}
