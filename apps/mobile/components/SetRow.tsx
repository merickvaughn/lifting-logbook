import { useEffect, useMemo, useRef, type ReactNode } from 'react';
import { StyleSheet, Text, TextInput, View, type LayoutChangeEvent } from 'react-native';

import { useRevealFocused } from '../lib/useKeyboardRoom';
import type { SendState } from '../lib/useSetLogger';
import { useTheme, type Theme } from '../theme';
import { Button } from './Button';

type Props = {
  /** "Set 1". */
  label: string;
  /**
   * The lift the set belongs to, e.g. "Squat", shown beside the label and naming the row's fields
   * and buttons to a screen reader, so a set can't be taken for another lift's once the lift's
   * name has scrolled away (#3121).
   */
  liftName: string;
  /**
   * What the plan asks for, e.g. "5 × 225 lbs", or "5+ × 225 lbs" on an AMRAP set; absent for a set
   * added past the plan (#3330), which says so instead.
   */
  planned?: string;
  amrap: boolean;
  /** Whether the weight is the load added to the body weight, as on a bodyweight lift (#1613). */
  addsLoad: boolean;
  /** The logged set in words, e.g. "5 × 225 lbs"; absent while the set is still to log. */
  logged?: string;
  /** A logged set's fields are open to change it (#3109). */
  editing?: boolean;
  weight: string;
  reps: string;
  onChange: (field: 'weight' | 'reps', value: string) => void;
  onLog: () => void;
  /** Opens a logged set's fields to change it; absent where a logged set can't be changed. */
  onEdit?: () => void;
  onSave?: () => void;
  onCancel?: () => void;
  /** Asks to remove the logged set (the screen confirms first). */
  onRemove?: () => void;
  send: SendState;
  onLayout?: (e: LayoutChangeEvent) => void;
  /** Shown under the weight and reps while they are: a set's stages, and an edit's modifications (#3107). */
  children?: ReactNode;
  /** Shown under the Log button while the set is unlogged: Remove for a set added past the plan (#3330). */
  afterLog?: ReactNode;
  /** Grows each time the timer leaves this set's own time (#3409): its reps field takes the focus. */
  repsDue?: number | null;
};

/**
 * One working set (#3054): its plan, then its weight and reps to log, or what was logged with Edit,
 * which opens its fields again to save or remove it (#3109). A failed write keeps the typed values
 * on screen with the reason and a Retry, which sends the same set again.
 */
export function SetRow({
  label,
  liftName,
  planned,
  amrap,
  addsLoad,
  logged,
  editing = false,
  weight,
  reps,
  onChange,
  onLog,
  onEdit,
  onSave,
  onCancel,
  onRemove,
  send,
  onLayout,
  children,
  afterLog,
  repsDue = null,
}: Props) {
  const { theme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const revealFocused = useRevealFocused();
  const sending = send.status === 'sending';
  const weightName = addsLoad ? 'Added weight (lbs)' : 'Weight (lbs)';
  // "Squat set 1": the lift named first, as a screen reader reads a button's name.
  const named = `${liftName} ${label.toLowerCase()}`;
  const showFields = logged === undefined || editing;
  // Which write a Retry sends again: a failed save saves, a failed remove removes.
  const failedOp = send.status === 'failed' ? send.op : undefined;
  const sendingOp = send.status === 'sending' ? send.op : undefined;

  // The set's own time ended (#3409, as the web's #3392): its reps are due, so the reps field takes
  // the focus, its text selected to type over. Not while the lifter is typing in another field, not
  // while a write is on its way, and not on a set already logged, which shows no field. Only a change
  // seen while the row is on screen counts: a row mounting while its reps are due leaves the focus.
  const repsInput = useRef<TextInput>(null);
  const repsDueSeen = useRef(repsDue);
  const repsLength = useRef(reps.length);
  repsLength.current = reps.length;
  useEffect(() => {
    if (repsDue === null || repsDue === repsDueSeen.current) return;
    repsDueSeen.current = repsDue;
    const field = repsInput.current;
    if (!field || sending) return;
    const focused = TextInput.State.currentlyFocusedInput();
    if (focused !== null && focused !== field) return;
    field.focus();
    field.setSelection(0, repsLength.current);
  }, [repsDue, sending]);
  return (
    <View style={styles.row} testID={`set-row-${liftName}-${label}`} onLayout={onLayout}>
      <Text style={styles.heading}>
        {label}
        <Text style={styles.lift}> · {liftName}</Text>
        {amrap ? <Text style={styles.amrap}> · AMRAP, as many reps as possible</Text> : null}
      </Text>
      <Text style={styles.planned}>{planned !== undefined ? `Planned: ${planned}` : 'Added past the plan'}</Text>
      {logged !== undefined && !editing ? (
        <>
          <Text style={styles.logged} accessibilityLiveRegion="polite">
            ✓ Logged {logged}
          </Text>
          {onEdit ? <Button label="Edit" accessibilityLabel={`Edit ${named}`} variant="secondary" onPress={onEdit} /> : null}
        </>
      ) : null}
      {showFields ? (
        <>
          <View style={styles.fields}>
            <View style={styles.field}>
              <Text style={styles.fieldLabel}>{weightName}</Text>
              <TextInput
                accessibilityLabel={`${named} ${weightName.toLowerCase()}`}
                onFocus={revealFocused}
                inputMode="decimal"
                keyboardType="decimal-pad"
                editable={!sending}
                onChangeText={(text) => onChange('weight', text)}
                style={styles.input}
                value={weight}
              />
            </View>
            <View style={styles.field}>
              <Text style={styles.fieldLabel}>Reps</Text>
              <TextInput
                ref={repsInput}
                accessibilityLabel={`${named} reps`}
                onFocus={revealFocused}
                inputMode="numeric"
                keyboardType="number-pad"
                editable={!sending}
                onChangeText={(text) => onChange('reps', text)}
                style={styles.input}
                value={reps}
              />
            </View>
          </View>
          {children}
          {send.status === 'failed' ? (
            <Text accessibilityRole="alert" style={styles.error}>
              {send.message}
            </Text>
          ) : null}
          {editing ? (
            <View style={styles.actions}>
              <Button
                label={sendingOp === 'save' ? 'Saving…' : failedOp === 'save' ? 'Retry saving' : 'Save'}
                accessibilityLabel={sendingOp === 'save' ? `Saving ${named}…` : failedOp === 'save' ? `Retry saving ${named}` : `Save ${named}`}
                disabled={sending}
                onPress={() => onSave?.()}
              />
              <Button label="Cancel" accessibilityLabel={`Cancel editing ${named}`} variant="secondary" disabled={sending} onPress={() => onCancel?.()} />
              <Button
                label={sendingOp === 'remove' ? 'Removing…' : failedOp === 'remove' ? 'Retry removing' : 'Remove set'}
                accessibilityLabel={
                  sendingOp === 'remove' ? `Removing ${named}…` : failedOp === 'remove' ? `Retry removing ${named}` : `Remove ${named}`
                }
                variant="secondary"
                disabled={sending}
                onPress={() => onRemove?.()}
              />
            </View>
          ) : send.status === 'failed' ? (
            <Button label={`Retry ${label.toLowerCase()}`} accessibilityLabel={`Retry ${named}`} onPress={onLog} />
          ) : (
            <Button
              label={sending ? `Logging ${label.toLowerCase()}…` : `Log ${label.toLowerCase()}`}
              accessibilityLabel={sending ? `Logging ${named}…` : `Log ${named}`}
              disabled={sending}
              onPress={onLog}
            />
          )}
          {editing ? null : afterLog}
        </>
      ) : null}
    </View>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    row: { gap: 8, paddingVertical: 12, borderTopWidth: 1, borderTopColor: theme.colorBorder },
    heading: { fontSize: 16, fontWeight: '600', color: theme.colorText },
    lift: { fontWeight: '400', color: theme.colorTextMuted },
    amrap: { fontWeight: '400', color: theme.colorText },
    planned: { fontSize: 14, color: theme.colorTextMuted },
    logged: { fontSize: 16, fontWeight: '600', color: theme.colorSuccessText },
    fields: { flexDirection: 'row', gap: 12 },
    field: { flex: 1, gap: 4 },
    fieldLabel: { fontSize: 14, color: theme.colorText },
    // The sign-in screen's field: its edge needs 3:1 (SC 1.4.11), as on the web (#2231, #2543).
    input: {
      minHeight: 48,
      borderWidth: 1,
      borderColor: theme.colorBorderField,
      borderRadius: 8,
      paddingHorizontal: 12,
      fontSize: 16,
      color: theme.colorText,
      backgroundColor: theme.colorSurface,
    },
    actions: { gap: 8 },
    error: { fontSize: 14, color: theme.colorErrorText },
  });
}
