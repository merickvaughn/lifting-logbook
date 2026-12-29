import { formatWeight } from '@lifting-logbook/core';
import type { WeightUnit } from '@lifting-logbook/types';
import {
  estimateLine,
  initialValue,
  loggedLine,
  parseWeight,
  rowUnit,
  type MissingMaxEntry,
} from '@lifting-logbook/view-models/trainingMaxes';
import { useState } from 'react';
import { Text, View } from 'react-native';

import { useApiClient } from '../api';
import { useTheme } from '../theme';
import { Button } from './Button';
import { TextField } from './TextField';

type Props = {
  entry: MissingMaxEntry;
  program: string;
  /** The lifter's unit: the max is saved in the row's own unit; this adds a conversion hint. */
  preferredUnit: WeightUnit;
  /** After a saved max, with the weight saved. */
  onSetUp: (lift: string, weight: number) => void;
  /** After a saved dismissal or its undo. */
  onDismissedChange: (liftId: string, dismissed: boolean) => void;
};

/**
 * The offer to set up a training max for one lift (#1246), the web's `MissingMaxRow` on a phone
 * (#3163): its weight, prefilled with the estimate, and **Set up** plus **Don't ask again** (or
 * **Ask again** once dismissed). A failed write keeps the value and says so under the row.
 */
export function MissingMaxRow({ entry, program, preferredUnit, onSetUp, onDismissedChange }: Props) {
  const { theme } = useTheme();
  const client = useApiClient();
  const unit = rowUnit(entry);
  const [value, setValue] = useState(() => initialValue(entry));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const logged = loggedLine(entry);

  async function setUp() {
    const weight = parseWeight(value);
    if (weight === null) {
      setError('Enter a positive number');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await client.updateTrainingMaxes(program, { maxes: [{ lift: entry.lift, weight, unit }] });
      onSetUp(entry.lift, weight);
    } catch {
      setError("Couldn't save the training max. Try again.");
    } finally {
      setBusy(false);
    }
  }

  async function toggleDismissed() {
    const dismissed = !entry.dismissed;
    setBusy(true);
    setError(null);
    try {
      if (dismissed) await client.dismissMissingTrainingMax(program, entry.liftId);
      else await client.undismissMissingTrainingMax(program, entry.liftId);
      onDismissedChange(entry.liftId, dismissed);
    } catch {
      setError("Couldn't save that. Try again.");
    } finally {
      setBusy(false);
    }
  }

  const hint =
    preferredUnit !== unit && value !== '' && Number.isFinite(Number(value))
      ? `≈ ${formatWeight(Number(value), unit, preferredUnit)}`
      : null;
  return (
    <View testID={`missing-max-${entry.liftId}`} style={{ gap: 8, paddingVertical: 8, borderBottomWidth: 1, borderColor: theme.colorBorder }}>
      <View>
        <Text style={{ fontSize: 16, fontWeight: '600', color: theme.colorText }}>{entry.name}</Text>
        {logged ? <Text style={{ fontSize: 14, color: theme.colorTextMuted }}>{logged}</Text> : null}
      </View>
      <TextField
        label={`${entry.name} training max (${unit})`}
        value={value}
        onChangeText={(text) => {
          // A comma-decimal keypad types "102,5"; parseWeight reads a point.
          setValue(text.replace(',', '.'));
          setError(null);
        }}
        keyboardType="decimal-pad"
        error={error}
      />
      <Text style={{ fontSize: 14, color: theme.colorTextMuted }}>
        {estimateLine(entry)}
        {hint ? ` · ${hint}` : ''}
      </Text>
      <Button label="Set up" onPress={setUp} disabled={busy} accessibilityLabel={`Set up ${entry.name}`} />
      <Button
        label={entry.dismissed ? 'Ask again' : "Don't ask again"}
        variant="secondary"
        onPress={toggleDismissed}
        disabled={busy}
        accessibilityLabel={`${entry.dismissed ? 'Ask again about' : "Don't ask again about"} ${entry.name}`}
      />
    </View>
  );
}
