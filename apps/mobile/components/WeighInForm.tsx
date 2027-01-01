import { addDaysUTC, localToday, parseIsoDate, toIsoDate, weighInBounds } from '@lifting-logbook/core';
import { ApiClientError } from '@lifting-logbook/api-client';
import type { BodyWeightResponse, WeightUnit } from '@lifting-logbook/types';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Keyboard, StyleSheet, Text, TextInput, View } from 'react-native';

import { useApiClient } from '../api';
import { useRevealFocused } from '../lib/useKeyboardRoom';
import { useTheme, type Theme } from '../theme';
import { Button } from './Button';

type Props = {
  /** The lifter's weight unit; the weigh-in is stored in it, as on the web. */
  unit: WeightUnit;
  /** Called after a weigh-in is saved, so the screen can read its findings again. */
  onSaved: () => void;
  /** Whether the form's tab is shown; each time it becomes shown, today's weigh-in is read again. */
  active: boolean;
  /**
   * Bumped when a weigh-in is saved elsewhere on the same screen (Physique's Find weigh-ins in my
   * notes, #3211), so the form reads again what a save would replace. Today has no such sibling.
   */
  readAgain?: number;
};

const show = (w: Pick<BodyWeightResponse, 'weight' | 'unit'>) => `${w.weight} ${w.unit}`;

/** The ISO day `days` before `iso`. */
const daysBefore = (iso: string, days: number) => toIsoDate(addDaysUTC(parseIsoDate(iso), -days));

/**
 * Records a weigh-in through the app's own signed-in client (#2882). Opening the web form instead
 * landed on a sign-in page, since the phone's browser has no session. It is for today unless the
 * lifter steps back to an earlier day, one day at a time (#3001); a native date picker would be a
 * new native dependency for what is usually yesterday.
 */
export function WeighInForm({ unit, onSaved, active, readAgain }: Props) {
  const { theme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const revealFocused = useRevealFocused();
  const client = useApiClient();
  const [weight, setWeight] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState('');
  /** That day's weigh-in, so the lifter sees that a save replaces it. */
  const [recorded, setRecorded] = useState<BodyWeightResponse | null>(null);
  /** The day the last read was for, so an earlier day with nothing on it can say so. */
  const [readFor, setReadFor] = useState<string | null>(null);
  const today = localToday();
  /** How many days before today the weigh-in is for; 0 is today. */
  const [back, setBack] = useState(0);
  const date = back === 0 ? today : daysBefore(today, back);
  const isToday = back === 0;
  // Home and Physique each have a form, and both stay mounted under the tabs (#2998).
  const labelId = `weigh-in-label${useId()}`;

  /** Counts saves, so a read that a save overtook doesn't replace the save's value. */
  const saves = useRef(0);

  // Read again each time the form's tab is shown: Today and Physique each keep a form mounted, and
  // a weigh-in saved on one tab changes what a save on the other replaces (#2998).
  // Also read again for each day the lifter steps to (#3001).
  useEffect(() => {
    if (!active) return;
    let current = true;
    const savesAtStart = saves.current;
    // Structure-only on failure: without the read the form still saves; it just can't say what a
    // save replaces. The save's own errors are shown. A save that lands after this read began keeps
    // its own value: the read is older.
    client.fetchBodyWeights({ from: date, to: date }).then(
      (entries) => {
        if (!current || saves.current !== savesAtStart) return;
        setRecorded(entries.find((e) => e.date === date) ?? null);
        setReadFor(date);
      },
      () => {},
    );
    return () => {
      current = false;
    };
  }, [client, date, active, readAgain]);

  function step(days: number) {
    setBack((b) => Math.max(0, b + days));
    // What's shown, and anything typed, was for the other day (#3001 usability re-run).
    setWeight('');
    setRecorded(null);
    setReadFor(null);
    setError(null);
    setDone('');
  }

  // Back to today once the tab is left, so a lifter coming back to log this morning's weight
  // doesn't save it over an earlier day's (#3001 usability test).
  useEffect(() => {
    if (active || back === 0) return;
    setBack(0);
    setWeight('');
    setRecorded(null);
    setReadFor(null);
    setError(null);
    setDone('');
  }, [active, back]);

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
      await client.recordBodyWeight({ date, weight: value, unit });
      saves.current += 1;
      // Named with what it replaced, so a second save for the day says something new (#2872).
      const replacing =
        recorded === null ? ''
        : recorded.weight === value && recorded.unit === unit ? ', the weight it already had'
        : `, replacing ${show(recorded)}`;
      setRecorded({ date, weight: value, unit });
      setWeight('');
      setDone(`Saved ${value} ${unit} for ${date}${replacing}.`);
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

  // The day in words, so an earlier day doesn't read like today (#3001 usability test).
  const when = isToday ? 'today' : back === 1 ? 'yesterday' : `${back} days ago`;
  const label = `Weight ${when}, ${date} (${unit})`;
  return (
    <View style={styles.form}>
      <Text style={styles.label} nativeID={labelId}>
        {label}
      </Text>
      <TextInput
        accessibilityLabelledBy={labelId}
        accessibilityLabel={label}
        onFocus={revealFocused}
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
      {/* Below Save, so the lifter's usual path (today) stays field then button. */}
      <View style={styles.days}>
        <View style={styles.day}>
          <Button
            label="Earlier day"
            variant="secondary"
            disabled={busy}
            accessibilityLabel={`Earlier day, ${daysBefore(date, 1)}`}
            onPress={() => step(1)}
          />
        </View>
        <View style={styles.day}>
          {/* No weigh-in for a day that hasn't come yet. */}
          <Button
            label="Later day"
            variant="secondary"
            disabled={busy || isToday}
            accessibilityLabel={isToday ? 'Later day' : `Later day, ${daysBefore(date, -1)}`}
            onPress={() => step(-1)}
          />
        </View>
      </View>
      {/* Below the buttons, so a message, or a day's weigh-in read in as the lifter steps through
          days, doesn't move them. */}
      {recorded !== null ? (
        <Text style={styles.text}>
          {isToday ? 'Recorded today' : `Recorded for ${date}`}: {show(recorded)}. Saving again replaces it.
        </Text>
      ) : !isToday && readFor === date ? (
        <Text style={styles.text}>Nothing recorded for {date} yet.</Text>
      ) : null}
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
    days: { flexDirection: 'row', gap: 8 },
    day: { flex: 1 },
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
