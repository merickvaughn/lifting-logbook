import type { LiftRecordResponse, WeightUnit } from '@lifting-logbook/types';
import { nonCycleSetLine, plainNonCycleSet } from '@lifting-logbook/view-models/nonCycle';
import { useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { useTheme, type Theme } from '../theme';
import { Button } from './Button';
import { TextField } from './TextField';

/** A set's fields while they're open to change it. */
export type SetDraft = { weight: string; reps: string };

/** Where a set's write stands. */
export type ItemSend = { status: 'idle' } | { status: 'sending'; op: 'save' | 'delete' } | { status: 'failed'; message: string };

type Props = {
  record: LiftRecordResponse;
  /** The lift's name, which `record.lift` may be an id for. */
  name: string;
  unit: WeightUnit;
  /** The open edit's fields, or undefined while the set shows as logged. */
  draft: SetDraft | undefined;
  send: ItemSend;
  /** True while another write is sending: one runs at a time, so this row's buttons wait. */
  locked: boolean;
  onEdit: () => void;
  onChange: (draft: SetDraft) => void;
  onSave: () => void;
  onCancel: () => void;
  /** Asks to delete the set (the screen confirms first). */
  onDelete: () => void;
};

/**
 * One set of a non-cycle workout (#3240), as the web's set list shows it, with Edit opening its
 * weight and reps to change them and Delete beside it. A set in a complex or group, or with drop or rest-pause
 * stages, shows read-only: only the web's forms edit those so far.
 */
export function NonCycleSetItem({ record, name, unit, draft, send, locked, onEdit, onChange, onSave, onCancel, onDelete }: Props) {
  const { theme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const label = `${name} set ${record.setNum}`;
  const sending = send.status === 'sending';
  const waiting = sending || locked;
  const plain = plainNonCycleSet(record);
  return (
    <View style={styles.row} testID={`non-cycle-set-${record.id}`}>
      <Text style={styles.line}>{nonCycleSetLine(record, name, unit)}</Text>
      {!plain ? <Text style={styles.muted}>Part of a complex, group or drop set: edit it on the web.</Text> : null}
      {send.status === 'failed' ? (
        <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.error}>
          {send.message}
        </Text>
      ) : null}
      {plain && draft === undefined ? (
        <View style={styles.fields}>
          <View style={styles.field}>
            <Button label="Edit" accessibilityLabel={`Edit ${label}`} variant="secondary" disabled={waiting} onPress={onEdit} />
          </View>
          <View style={styles.field}>
            <Button
              label={sending && send.op === 'delete' ? 'Deleting…' : 'Delete'}
              accessibilityLabel={`Delete ${label}`}
              variant="secondary"
              disabled={waiting}
              onPress={onDelete}
            />
          </View>
        </View>
      ) : null}
      {plain && draft !== undefined ? (
        <View style={styles.form}>
          <View style={styles.fields}>
            <View style={styles.field}>
              <TextField
                label={`${label} weight (lbs)`}
                value={draft.weight}
                onChangeText={(weight) => onChange({ ...draft, weight })}
                inputMode="decimal"
                keyboardType="decimal-pad"
                editable={!sending}
              />
            </View>
            <View style={styles.field}>
              <TextField
                label={`${label} reps`}
                value={draft.reps}
                onChangeText={(reps) => onChange({ ...draft, reps })}
                inputMode="numeric"
                keyboardType="number-pad"
                editable={!sending}
              />
            </View>
          </View>
          <Button
            label={sending && send.op === 'save' ? 'Saving…' : 'Save'}
            accessibilityLabel={`Save ${label}`}
            disabled={waiting}
            onPress={onSave}
          />
          <Button label="Cancel" accessibilityLabel={`Cancel editing ${label}`} variant="secondary" disabled={sending} onPress={onCancel} />
        </View>
      ) : null}
    </View>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    row: { gap: 8, paddingVertical: 12, borderTopWidth: 1, borderTopColor: theme.colorBorder },
    line: { fontSize: 16, color: theme.colorText },
    muted: { fontSize: 14, color: theme.colorTextMuted },
    form: { gap: 8 },
    // Bottom-aligned, so a field whose long label wraps still lines up with its neighbour.
    fields: { flexDirection: 'row', gap: 12, alignItems: 'flex-end' },
    field: { flex: 1 },
    error: { fontSize: 14, color: theme.colorErrorText },
  });
}
