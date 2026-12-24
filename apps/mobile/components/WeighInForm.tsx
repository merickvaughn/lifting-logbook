import { localToday } from '@lifting-logbook/core';
import { ApiClientError } from '@lifting-logbook/api-client';
import type { WeightUnit } from '@lifting-logbook/types';
import { useMemo, useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';

import { useApiClient } from '../api';
import { useTheme, type Theme } from '../theme';
import { Button } from './Button';

type Props = {
  /** The lifter's weight unit; the weigh-in is stored in it, as on the web. */
  unit: WeightUnit;
  /** Called after a weigh-in is saved, so the screen can read its findings again. */
  onSaved: () => void;
};

/**
 * Records today's weigh-in through the app's own signed-in client (#2882). Opening the web form
 * instead landed on a sign-in page, since the phone's browser has no session. An earlier date is
 * still recorded on the web's History page.
 */
export function WeighInForm({ unit, onSaved }: Props) {
  const { theme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const client = useApiClient();
  const [weight, setWeight] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState('');
  const today = localToday();

  async function save() {
    setDone('');
    // A phone set to a comma-decimal language types "81,5".
    const value = Number(weight.trim().replace(',', '.'));
    if (weight.trim() === '' || !Number.isFinite(value) || value <= 0) {
      setError('Enter a weight above 0.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await client.recordBodyWeight({ date: today, weight: value, unit });
      setWeight('');
      setDone(`Saved ${value} ${unit} for ${today}.`);
      onSaved();
    } catch (e) {
      // The API's own words for a weight it refuses (out of bounds); otherwise the connection.
      const refused = e instanceof ApiClientError && (e.status === 400 || e.status === 422) && e.body?.message !== undefined;
      setError(refused ? e.message : 'Couldn’t save the weigh-in. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  }

  const label = `Weight today, ${today} (${unit})`;
  return (
    <View style={styles.form}>
      <Text style={styles.label} nativeID="weigh-in-label">
        {label}
      </Text>
      <TextInput
        accessibilityLabelledBy="weigh-in-label"
        accessibilityLabel={label}
        inputMode="decimal"
        keyboardType="decimal-pad"
        onChangeText={(text) => {
          setWeight(text);
          setError(null);
          setDone('');
        }}
        onSubmitEditing={save}
        style={styles.input}
        value={weight}
      />
      {error === null ? null : (
        <Text accessibilityRole="alert" style={styles.error}>
          {error}
        </Text>
      )}
      {done === '' ? null : (
        <Text accessibilityLiveRegion="polite" style={styles.done}>
          {done}
        </Text>
      )}
      <Button label={busy ? 'Saving…' : 'Save weigh-in'} disabled={busy} onPress={save} />
    </View>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    form: { gap: 8 },
    label: { fontSize: 14, fontWeight: '600', color: theme.colorText },
    // The sign-in screen's field: its edge needs 3:1 (SC 1.4.11), as on the web (#2231, #2543).
    input: {
      minHeight: 48,
      borderWidth: 1,
      borderColor: theme.colorBorderField,
      borderRadius: 8,
      paddingHorizontal: 12,
      fontSize: 16,
      color: theme.colorText,
    },
    error: { fontSize: 14, color: theme.colorErrorText },
    done: { fontSize: 14, color: theme.colorText },
  });
}
