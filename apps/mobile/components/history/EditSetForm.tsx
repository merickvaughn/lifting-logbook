import type { WeightUnit } from '@lifting-logbook/types';
import {
  bodyWeightIncludedHint,
  deleteSetFailureMessage,
  editSetChanges,
  editSetName,
  editSetStartingWeight,
  editSetWeightLabel,
  lockedWeightHint,
  MAX_SET_NOTES_LENGTH,
  saveSetFailureMessage,
  setWeightLocked,
  type EnrichedRecord,
} from '@lifting-logbook/view-models/history';
import { useRef, useState } from 'react';
import { Alert, Text, View } from 'react-native';

import { useApiClient } from '../../api';
import { useTheme } from '../../theme';
import { Button } from '../Button';
import { TextField } from '../TextField';

type Props = {
  record: EnrichedRecord;
  liftName: string;
  /** The set's macrocycle, which the write names. */
  macrocycleId: string;
  unit: WeightUnit;
  /** Closes the form: `saved` is true after a save, false on Cancel. */
  onDone: (saved: boolean) => void;
  /** The set was deleted. */
  onDeleted: () => void;
  /** Told when a save or delete starts and ends, so no other set's form opens meanwhile. */
  onBusy: (busy: boolean) => void;
};

/**
 * Lift History's edit of one logged set (#3267), as the web's EditSetForm does it (#1995, #2158):
 * weight, reps and notes, with Save, Cancel and Delete. The rules (which weights are locked, what's
 * checked, what's sent, what a refusal says) are `@lifting-logbook/view-models/history`'s.
 */
export function EditSetForm({ record, liftName, macrocycleId, unit, onDone, onDeleted, onBusy }: Props) {
  const { theme } = useTheme();
  const client = useApiClient();
  const locked = setWeightLocked(record);
  const lockHint = lockedWeightHint(record);
  const bodyWeightHint = bodyWeightIncludedHint(record, unit);
  const [weight, setWeight] = useState(() => editSetStartingWeight(record, unit));
  const [reps, setReps] = useState(String(record.reps));
  const [notes, setNotes] = useState(record.notes);
  const [busy, setBusy] = useState<'save' | 'delete' | null>(null);
  const [error, setError] = useState<{ field: 'weight' | 'reps' | null; message: string } | null>(null);
  // True while the delete question is open, so a second tap doesn't stack another.
  const asking = useRef(false);
  const label = `${liftName} set of ${record.date}`;

  async function save() {
    const outcome = editSetChanges(record, { weight, reps, notes }, unit);
    if (!outcome.ok) {
      setError({ field: outcome.field, message: outcome.message });
      return;
    }
    setError(null);
    setBusy('save');
    onBusy(true);
    try {
      await client.updateLiftRecord(record.program, record.id, outcome.changes, macrocycleId);
      onBusy(false);
      onDone(true);
    } catch (err) {
      setError({ field: null, message: saveSetFailureMessage(err) });
      setBusy(null);
      onBusy(false);
    }
  }

  async function remove() {
    setError(null);
    setBusy('delete');
    onBusy(true);
    try {
      await client.deleteLiftRecord(record.program, record.id, macrocycleId);
      onBusy(false);
      onDeleted();
    } catch (err) {
      setError({ field: null, message: deleteSetFailureMessage(err) });
      setBusy(null);
      onBusy(false);
    }
  }

  function confirmDelete() {
    if (asking.current) return;
    asking.current = true;
    const answered = () => {
      asking.current = false;
    };
    Alert.alert(
      `Delete ${editSetName(liftName, record, unit)}?`,
      'This can’t be undone.',
      [
        { text: 'Cancel', style: 'cancel', onPress: answered },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: () => {
            answered();
            void remove();
          },
        },
      ],
      { onDismiss: answered },
    );
  }

  return (
    <View testID={`edit-set-${record.id}`} style={{ gap: 12, marginTop: 8 }}>
      {/* A refused write's message sits above the fields, as on the web (#2976); a field's own
          message is under that field. */}
      {error && error.field === null ? (
        <Text accessibilityRole="alert" style={{ fontSize: 14, color: theme.colorErrorText }}>
          {error.message}
        </Text>
      ) : null}
      {bodyWeightHint ? <Text style={{ fontSize: 14, color: theme.colorTextMuted }}>{bodyWeightHint}</Text> : null}
      <TextField
        label={editSetWeightLabel(record, unit)}
        value={weight}
        onChangeText={setWeight}
        keyboardType="decimal-pad"
        editable={!locked && busy === null}
        selectTextOnFocus
        error={error?.field === 'weight' ? error.message : null}
      />
      {lockHint ? <Text style={{ fontSize: 14, color: theme.colorTextMuted }}>{lockHint}</Text> : null}
      <TextField
        label="Reps"
        value={reps}
        onChangeText={setReps}
        keyboardType="number-pad"
        editable={busy === null}
        selectTextOnFocus
        error={error?.field === 'reps' ? error.message : null}
      />
      <TextField label="Notes" value={notes} onChangeText={setNotes} maxLength={MAX_SET_NOTES_LENGTH} editable={busy === null} />
      <Button label={busy === 'save' ? 'Saving…' : 'Save'} accessibilityLabel={`Save ${label}`} disabled={busy !== null} onPress={() => void save()} />
      <Button label="Cancel" accessibilityLabel={`Cancel editing ${label}`} variant="secondary" disabled={busy !== null} onPress={() => onDone(false)} />
      <Button
        label={busy === 'delete' ? 'Deleting…' : 'Delete'}
        accessibilityLabel={`Delete ${label}`}
        variant="secondary"
        disabled={busy !== null}
        onPress={confirmDelete}
      />
    </View>
  );
}
