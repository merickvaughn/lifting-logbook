import { localToday } from '@lifting-logbook/core';
import type { ImportBatchSummary } from '@lifting-logbook/types';
import { undoSummary } from '@lifting-logbook/view-models/importUndo';
import { useRef, useState, type ReactElement } from 'react';
import { Alert, Text, View } from 'react-native';

import { useApiClient } from '../../api';
import { useTheme } from '../../theme';
import { Button } from '../Button';

/**
 * Undo of a whole import from Macrocycles (#3267), as the web's History does it (#1257): asked
 * first, one undo at a time (an import shows its Undo on every macrocycle it touched), and its
 * outcome kept across the read that follows, which removes the rows it undid.
 *
 * `control(key, batch, label)` draws one Undo: `key` names the row it's on, so a refusal shows
 * under that row only.
 */
export function useImportUndo(onUndone: () => void): {
  result: string | null;
  control: (key: string, batch: ImportBatchSummary, label: string) => ReactElement;
} {
  const { theme } = useTheme();
  const client = useApiClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ key: string; message: string } | null>(null);
  const [result, setResult] = useState<string | null>(null);
  // True while a question is open, so a second tap doesn't stack another.
  const asking = useRef(false);

  async function undo(batch: ImportBatchSummary, key: string) {
    setBusy(true);
    try {
      setResult(undoSummary(await client.undoImport(batch.program, batch.id, localToday())));
      onUndone();
    } catch (e) {
      setError({ key, message: e instanceof Error && e.message ? e.message : 'Undo failed' });
    } finally {
      setBusy(false);
    }
  }

  function confirm(batch: ImportBatchSummary, key: string) {
    if (asking.current) return;
    asking.current = true;
    setError(null);
    setResult(null);
    const answered = () => {
      asking.current = false;
    };
    Alert.alert(
      'Undo this import?',
      'Every set it added goes, from every program and macrocycle it wrote to.',
      [
        { text: 'Cancel', style: 'cancel', onPress: answered },
        {
          text: 'Undo import',
          style: 'destructive',
          onPress: () => {
            answered();
            void undo(batch, key);
          },
        },
      ],
      { onDismiss: answered },
    );
  }

  const control = (key: string, batch: ImportBatchSummary, label: string) => (
    <View style={{ gap: 8, marginTop: 8 }}>
      <Button
        label={busy ? 'Undoing…' : 'Undo import'}
        variant="secondary"
        accessibilityLabel={label}
        disabled={busy}
        onPress={() => confirm(batch, key)}
      />
      {error?.key === key ? (
        <Text accessibilityRole="alert" style={{ fontSize: 14, color: theme.colorErrorText }}>
          {error.message}
        </Text>
      ) : null}
    </View>
  );

  return { result, control };
}
