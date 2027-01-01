import { SKIP_REASON_LABELS } from '@lifting-logbook/core';
import type { SkipReason } from '@lifting-logbook/types';
import { SKIP_REASONS } from '@lifting-logbook/types/values';
import { writeFailureMessage } from '@lifting-logbook/view-models/writeFailure';
import { useState } from 'react';
import { Text, View } from 'react-native';

import { useApiClient } from '../api';
import { macrocycleChanged } from '../lib/macrocycleChanged';
import { WORKOUT_CHANGED_MESSAGE } from '../lib/manageLifts';
import { useTheme } from '../theme';
import { Button } from './Button';
import { ErrorText } from './ErrorText';
import { RadioOption } from './RadioOption';
import { TextField } from './TextField';

type Props = {
  program: string;
  macrocycleNum: number;
  /** The macrocycle's stable id, sent with the write (#1198). */
  macrocycleId: string | undefined;
  workoutNum: number;
  skipped: boolean;
  /** Reads the workout again after a write, or after the API said its macrocycle changed. */
  onChanged: () => void;
};

/**
 * The web's Mark as Skipped on a workout's detail screen (`SkipForm`, #3575): a reason from the
 * compliance list (requirement-320) and an optional note, or Undo Skip on a skipped workout. The
 * screen offers it only for a workout with nothing logged, as the web does.
 */
export function SkipForm({ program, macrocycleNum, macrocycleId, workoutNum, skipped, onChanged }: Props) {
  const client = useApiClient();
  const { theme } = useTheme();
  const [open, setOpen] = useState(false);
  const [reasonCode, setReasonCode] = useState<SkipReason | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>(undefined);
  const [said, setSaid] = useState('');

  const close = () => {
    setOpen(false);
    setReasonCode(null);
    setNote('');
    setError(undefined);
  };

  const write = (send: () => Promise<void>, done: string, failed: string) => {
    setBusy(true);
    setError(undefined);
    send().then(
      () => {
        setBusy(false);
        close();
        setSaid(done);
        onChanged();
      },
      (err: unknown) => {
        setBusy(false);
        if (macrocycleChanged(err)) {
          setError(WORKOUT_CHANGED_MESSAGE);
          onChanged();
          return;
        }
        setError(writeFailureMessage(err, failed));
      },
    );
  };

  const skip = () => {
    const text = note.trim();
    write(
      () =>
        client.skipWorkout(
          program,
          macrocycleNum,
          workoutNum,
          { ...(text ? { reason: text } : {}), ...(reasonCode ? { reasonCode } : {}) },
          macrocycleId,
        ),
      'Workout skipped.',
      'Couldn’t skip the workout. Check your connection and try again.',
    );
  };

  const unskip = () =>
    write(
      () => client.unskipWorkout(program, macrocycleNum, workoutNum, macrocycleId),
      'Skip undone.',
      'Couldn’t undo the skip. Check your connection and try again.',
    );

  const muted = { fontSize: 14, color: theme.colorTextMuted } as const;
  return (
    <View testID="skip-form" style={{ gap: 8 }}>
      {/* Always rendered, so a screen reader hears its text change. Above the button, not below it:
          the usability run found the last line of the page half under Android's gesture bar. */}
      <Text accessibilityLiveRegion="polite" style={{ fontSize: 15, color: theme.colorText }}>
        {said}
      </Text>
      {open ? (
        <View style={{ gap: 12 }}>
          {skipped ? (
            <Text style={{ fontSize: 15, color: theme.colorText }}>
              The workout will go back to Upcoming, or to Missed if its day has passed. Any reason you gave is removed.
            </Text>
          ) : (
            <>
              <Text style={{ fontSize: 15, color: theme.colorText }}>
                Today will show this workout as skipped. It won’t count as done in your progress.
              </Text>
              {/* The label sits outside the group, which a screen reader names by it, as EquipmentChoice does. */}
              <Text style={{ fontSize: 14, fontWeight: '600', color: theme.colorText }}>Reason (optional)</Text>
              <Text style={muted}>Injury, excessive fatigue and illness still count as missed, but History shows them apart.</Text>
              <View accessibilityRole="radiogroup" accessibilityLabel="Reason (optional)" style={{ gap: 8 }}>
                <RadioOption label="No reason" checked={reasonCode === null} disabled={busy} onPress={() => setReasonCode(null)} />
                {SKIP_REASONS.map((code) => (
                  <RadioOption
                    key={code}
                    label={SKIP_REASON_LABELS[code]}
                    checked={reasonCode === code}
                    disabled={busy}
                    onPress={() => setReasonCode(code)}
                  />
                ))}
              </View>
              <TextField
                label="Note (optional)"
                value={note}
                onChangeText={setNote}
                placeholder="e.g. Tweaked a knee warming up"
                maxLength={500}
                editable={!busy}
              />
            </>
          )}
          <ErrorText text={error} />
          <Button label="Cancel" variant="secondary" disabled={busy} onPress={close} />
          {skipped ? (
            <Button label={busy ? 'Undoing…' : 'Undo Skip'} disabled={busy} onPress={unskip} />
          ) : (
            <Button label={busy ? 'Skipping…' : 'Skip Workout'} disabled={busy} onPress={skip} />
          )}
        </View>
      ) : (
        <Button
          label={skipped ? 'Undo Skip' : 'Mark as Skipped'}
          variant="secondary"
          onPress={() => {
            setSaid('');
            setOpen(true);
          }}
        />
      )}
    </View>
  );
}
