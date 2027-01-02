import type { WeightUnit } from '@lifting-logbook/types';
import { maxFromWorkingWeight, parseWeight } from '@lifting-logbook/view-models/trainingMaxes';
import { useState } from 'react';
import { Keyboard, Text, View } from 'react-native';

import { useApiClient } from '../api';
import { useTheme } from '../theme';
import { Button } from './Button';
import { Card } from './Card';
import { TextField } from './TextField';

type NoMaxLift = { lift: string; name: string; share: number; reps: number };

/**
 * Under a lift with no training max where its sets are listed, as on Today and a workout's detail
 * screen (#3493): why they read 0, in the card's words, and where it is set. Only this card sets it:
 * Settings → Training Maxes lists a lift only once it has a max or logged sets, which the usability
 * test found left no field for a lift like this one.
 */
export function noMaxLine(unit: WeightUnit): string {
  return `No training max in this program yet, so its weights show 0 ${unit}. The Workout tab asks for it when this workout is up.`;
}

type Props = {
  program: string;
  /**
   * The lifts the workout planned at 0 because they have no training max, each once, with the reps
   * of the set each plans heaviest and the share of the max that set is planned at (#3544).
   */
  lifts: readonly NoMaxLift[];
  /** The lifter's unit, which a max set here is saved in. */
  unit: WeightUnit;
  /** After a saved max: the workout is read again, so its sets plan from it. */
  onSaved: () => void;
};

/**
 * Lifts with no training max, whose weights would read 0 (#3169): says so, and asks what the
 * lifter lifts for each one's reps, since a lifter knows a working weight, not a max (#3544). The
 * max is worked back from that weight and saved. Neither Training Maxes screen can set a first max
 * for a lift with no logged sets, so the workout is where it gets set.
 */
export function NoMaxCard({ program, lifts, unit, onSaved }: Props) {
  const { theme } = useTheme();
  const names = lifts.map((l) => l.name).join(', ');
  // Keep in step with noMaxLine, which says the same of one lift under its name.
  return (
    // The screen's own cards sit 16 below what comes before them; Card has no margin of its own.
    <Card testID="no-max-card" style={{ marginTop: 16 }}>
      <Text accessibilityRole="header" style={{ fontSize: 18, fontWeight: '600', color: theme.colorTextHeading }}>
        Training max needed
      </Text>
      <Text style={{ fontSize: 16, color: theme.colorText }}>
        {lifts.length === 1 ? `${names} has` : `${names} have`} no training max in this program yet, so {lifts.length === 1 ? 'its' : 'their'}{' '}
        weights show 0 {unit}. Enter what you lift for the reps asked, and the app works out{' '}
        {lifts.length === 1 ? 'its' : 'each'} max from it.
      </Text>
      {lifts.map((l) => (
        <NoMaxRow key={l.lift} program={program} lift={l} unit={unit} onSaved={onSaved} />
      ))}
    </Card>
  );
}

function NoMaxRow({ program, lift, unit, onSaved }: Omit<Props, 'lifts'> & { lift: NoMaxLift }) {
  const client = useApiClient();
  const { theme } = useTheme();
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The max saved, while the workout is read again: that read can take a while, so the row says so.
  const [saved, setSaved] = useState<number | null>(null);

  async function save() {
    const weight = parseWeight(value);
    if (weight === null) {
      setError('Enter a positive number');
      return;
    }
    Keyboard.dismiss();
    setBusy(true);
    setError(null);
    setSaved(null);
    const max = maxFromWorkingWeight(weight, lift.share);
    try {
      await client.updateTrainingMaxes(program, { maxes: [{ lift: lift.lift, weight: max, unit }] });
      setSaved(max);
      onSaved();
    } catch {
      setError("Couldn't save the weight. Try again.");
    } finally {
      // A read after the save that fails keeps the card, so Set must work again.
      setBusy(false);
    }
  }

  return (
    <View style={{ gap: 8 }}>
      <TextField
        label={`${lift.name}: what do you lift for ${lift.reps}? (${unit})`}
        value={value}
        onChangeText={(text) => {
          // A comma-decimal keypad types "102,5"; parseWeight reads a point.
          setValue(text.replace(',', '.'));
          setError(null);
          setSaved(null);
        }}
        keyboardType="decimal-pad"
        error={error}
      />
      {saved !== null ? (
        <Text accessibilityLiveRegion="polite" style={{ fontSize: 16, color: theme.colorText }}>
          Saved a training max of {saved} {unit}. Planning {lift.name}’s sets…
        </Text>
      ) : null}
      <Button label={busy ? 'Saving…' : 'Set'} onPress={save} disabled={busy} accessibilityLabel={`Set ${lift.name} weight`} />
    </View>
  );
}
