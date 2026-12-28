import { localToday, weighInBounds } from '@lifting-logbook/core';
import { ApiClientError } from '@lifting-logbook/api-client';
import type { BodyWeightResponse, WeightUnit } from '@lifting-logbook/types';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Keyboard, StyleSheet, Text, TextInput, View } from 'react-native';

import { useApiClient } from '../api';
import { useTheme, type Theme } from '../theme';
import { Button } from './Button';

type Props = {
  /** The lifter's weight unit; the weigh-in is stored in it, as on the web. */
  unit: WeightUnit;
  /** Called after a weigh-in is saved, so the screen can read its findings again. */
  onSaved: () => void;
  /** Whether the form's tab is shown; each time it becomes shown, today's weigh-in is read again. */
  active: boolean;
};

const show = (w: Pick<BodyWeightResponse, 'weight' | 'unit'>) => `${w.weight} ${w.unit}`;

/**
 * Records today's weigh-in through the app's own signed-in client (#2882). Opening the web form
 * instead landed on a sign-in page, since the phone's browser has no session. An earlier date is
 * still recorded on the web's History page.
 */
export function WeighInForm({ unit, onSaved, active }: Props) {
  const { theme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const client = useApiClient();
  const [weight, setWeight] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState('');
  /** Today's weigh-in, so the lifter sees that a save replaces it. */
  const [recorded, setRecorded] = useState<BodyWeightResponse | null>(null);
  const today = localToday();
  // Home and Physique each have a form, and both stay mounted under the tabs (#2998).
  const labelId = `weigh-in-label${useId()}`;

  /** Counts saves, so a read that a save overtook doesn't replace the save's value. */
  const saves = useRef(0);

  // Read again each time the form's tab is shown: Today and Physique each keep a form mounted, and
  // a weigh-in saved on one tab changes what a save on the other replaces (#2998).
  useEffect(() => {
    if (!active) return;
    let current = true;
    const savesAtStart = saves.current;
    // Structure-only on failure: without the read the form still saves; it just can't say what a
    // save replaces. The save's own errors are shown. A save that lands after this read began keeps
    // its own value: the read is older.
    client.fetchBodyWeights({ from: today, to: today }).then(
      (entries) =>
        current && saves.current === savesAtStart && setRecorded(entries.find((e) => e.date === today) ?? null),
      () => {},
    );
    return () => {
      current = false;
    };
  }, [client, today, active]);

  async function save() {
    setDone('');
    const { min, max } = weighInBounds(unit);
    // A phone set to a comma-decimal language types "81,5".
    const value = Number(weight.trim().replace(',', '.'));
    if (weight.trim() === '' || !Number.isFinite(value) || value < min || value > max) {
      setError(`Enter a weight between ${min} and ${max} ${unit}.`);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await client.recordBodyWeight({ date: today, weight: value, unit });
      saves.current += 1;
      // Named with what it replaced, so a second save for today says something new (#2872).
      const replacing =
        recorded === null ? ''
        : recorded.weight === value && recorded.unit === unit ? ', the weight it already had'
        : `, replacing ${show(recorded)}`;
      setRecorded({ date: today, weight: value, unit });
      setWeight('');
      setDone(`Saved ${value} ${unit} for ${today}${replacing}.`);
      // The keyboard hides the tab bar while it's open; once saved, nothing is left to type (#3128).
      Keyboard.dismiss();
      onSaved();
    } catch (e) {
      // The API's own words for a weight it refuses; otherwise the connection.
      const refused = e instanceof ApiClientError && (e.status === 400 || e.status === 422) && e.body?.message !== undefined;
      setError(refused ? e.message : 'Couldn’t save the weigh-in. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  }

  const label = `Weight today, ${today} (${unit})`;
  return (
    <View style={styles.form}>
      <Text style={styles.label} nativeID={labelId}>
        {label}
      </Text>
      {recorded === null ? null : (
        <Text style={styles.text}>Recorded today: {show(recorded)}. Saving again replaces it.</Text>
      )}
      <TextInput
        accessibilityLabelledBy={labelId}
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
      <Button label={busy ? 'Saving…' : 'Save weigh-in'} disabled={busy} onPress={save} />
      {/* Below the button, so a message doesn't move it. */}
      {error === null ? null : (
        <Text accessibilityRole="alert" style={styles.error}>
          {error}
        </Text>
      )}
      {done === '' ? null : (
        <Text accessibilityLiveRegion="polite" style={styles.text}>
          {done}
        </Text>
      )}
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
    text: { fontSize: 14, color: theme.colorText },
  });
}
