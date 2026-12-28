import { localToday } from '@lifting-logbook/core';
import type { TrainingMaxImportBatchSummary } from '@lifting-logbook/types';
import { undoSummary } from '@lifting-logbook/view-models/trainingMaxes';
import { useState } from 'react';
import { Alert, Text, View } from 'react-native';

import { useApiClient } from '../../api';
import { useTheme } from '../../theme';
import { Button } from '../Button';
import { Card } from '../Card';
import { SectionHeading } from './SectionHeading';

/** When the import was committed, in UTC as the web shows it. */
const committedAt = (createdAt: string) => `${createdAt.slice(0, 10)} ${createdAt.slice(11, 16)} UTC`;

type Props = {
  /** `null`: the list couldn't be read, so no Undo is offered. */
  imports: TrainingMaxImportBatchSummary[] | null;
  /** After an undo, so the maxes it put back are read again. */
  onUndone: () => void;
};

/**
 * The program's training-maxes imports, newest first, each with **Undo import** (#1405), asked
 * first. One undo runs at a time; its outcome stays under the heading.
 */
export function MaxImportsCard({ imports, onUndone }: Props) {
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
    Alert.alert('Undo this import?', `The import of ${committedAt(batch.createdAt)}. A max edited since the import is left as it is.`, [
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
          Undo an import to put back the maxes it changed. A max edited since the import is left as it is.
        </Text>
      )}
      <View accessibilityLiveRegion="polite">
        {result !== null ? <Text style={{ fontSize: 14, color: theme.colorText }}>{result}</Text> : null}
      </View>
      {(imports ?? []).map((batch) => {
        const when = committedAt(batch.createdAt);
        return (
          <View key={batch.id} style={{ gap: 8 }}>
            <Text style={{ fontSize: 16, color: theme.colorText }}>Import of {when}</Text>
            <Button
              label={busy ? 'Undoing…' : 'Undo import'}
              variant="secondary"
              disabled={busy}
              accessibilityLabel={`Undo the import of ${when}`}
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
