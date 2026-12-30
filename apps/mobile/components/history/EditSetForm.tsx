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
import { useRef } from 'react';
import { Alert, Text, View } from 'react-native';

import { useApiClient } from '../../api';
import { useTheme } from '../../theme';
import { Button } from '../Button';
import { TextField } from '../TextField';

/**
 * An open edit of one set: what's typed, the last refusal, and the write in flight. Held by the
 * list, not the form, since the form sits in a list row that unmounts when it scrolls away or the
 * view changes, and must come back as it was, still waiting on its write (#3267).
 */
export type SetEdit = {
  id: string;
  weight: string;
  reps: string;
  notes: string;
  error: { field: 'weight' | 'reps' | null; message: string } | null;
  busy: 'save' | 'delete' | null;
};

/** A new edit of `record`, its fields filled as Lift History shows the set. */
export function startSetEdit(record: EnrichedRecord, unit: WeightUnit): SetEdit {
  return { id: record.id, weight: editSetStartingWeight(record, unit), reps: String(record.reps), notes: record.notes, error: null, busy: null };
}

type Props = {
  record: EnrichedRecord;
  liftName: string;
  /** The set's macrocycle, which the write names. */
  macrocycleId: string;
  unit: WeightUnit;
  edit: SetEdit;
  /** Changes the edit; an updater, since a write's answer can arrive after later typing. */
  onEdit: (change: (edit: SetEdit) => SetEdit) => void;
  /** Closes the form: `saved` is true after a save, false on Cancel. */
  onDone: (saved: boolean, id: string) => void;
  /** The set was deleted. */
  onDeleted: (id: string) => void;
};

/**
 * Lift History's edit of one logged set (#3267), as the web's EditSetForm does it (#1995, #2158):
 * weight, reps and notes, with Save, Cancel and Delete. The rules (which weights are locked, what's
 * checked, what's sent, what a refusal says) are `@lifting-logbook/view-models/history`'s.
 */
export function EditSetForm({ record, liftName, macrocycleId, unit, edit, onEdit, onDone, onDeleted }: Props) {
  const { theme } = useTheme();
  const client = useApiClient();
  const locked = setWeightLocked(record);
  const lockHint = lockedWeightHint(record);
  const bodyWeightHint = bodyWeightIncludedHint(record, unit);
  const { weight, reps, notes, error, busy } = edit;
  // True while the delete question is open, so a second tap doesn't stack another.
  const asking = useRef(false);
  const label = `${liftName} set of ${record.date}`;

  async function save() {
    const outcome = editSetChanges(record, { weight, reps, notes }, unit);
    if (!outcome.ok) {
      onEdit((e) => ({ ...e, error: { field: outcome.field, message: outcome.message } }));
      return;
    }
    onEdit((e) => ({ ...e, error: null, busy: 'save' }));
    try {
      await client.updateLiftRecord(record.program, record.id, outcome.changes, macrocycleId);
      onDone(true, record.id);
    } catch (err) {
      onEdit((e) => ({ ...e, error: { field: null, message: saveSetFailureMessage(err) }, busy: null }));
    }
  }

  async function remove() {
    onEdit((e) => ({ ...e, error: null, busy: 'delete' }));
    try {
      await client.deleteLiftRecord(record.program, record.id, macrocycleId);
      onDeleted(record.id);
    } catch (err) {
      onEdit((e) => ({ ...e, error: { field: null, message: deleteSetFailureMessage(err) }, busy: null }));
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
        onChangeText={(v) => onEdit((e) => ({ ...e, weight: v }))}
        keyboardType="decimal-pad"
        editable={!locked && busy === null}
        selectTextOnFocus
        error={error?.field === 'weight' ? error.message : null}
      />
      {lockHint ? <Text style={{ fontSize: 14, color: theme.colorTextMuted }}>{lockHint}</Text> : null}
      <TextField
        label="Reps"
        value={reps}
        onChangeText={(v) => onEdit((e) => ({ ...e, reps: v }))}
        keyboardType="number-pad"
        editable={busy === null}
        selectTextOnFocus
        error={error?.field === 'reps' ? error.message : null}
      />
      <TextField
        label="Notes"
        value={notes}
        onChangeText={(v) => onEdit((e) => ({ ...e, notes: v }))}
        maxLength={MAX_SET_NOTES_LENGTH}
        editable={busy === null}
      />
      <Button label={busy === 'save' ? 'Saving…' : 'Save'} accessibilityLabel={`Save ${label}`} disabled={busy !== null} onPress={() => void save()} />
      <Button label="Cancel" accessibilityLabel={`Cancel editing ${label}`} variant="secondary" disabled={busy !== null} onPress={() => onDone(false, record.id)} />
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
