import { useMemo } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';

import { useTheme, type Theme } from '../theme';
import { Button } from './Button';

/** Where a set's Log stands: not sent, on its way, or refused or lost with the reason. */
export type SendState = { status: 'idle' } | { status: 'sending' } | { status: 'failed'; message: string };

type Props = {
  /** "Set 1", which names the row's fields and button to a screen reader. */
  label: string;
  /** What the plan asks for, e.g. "5 × 225 lbs", or "5+ × 225 lbs" on an AMRAP set. */
  planned: string;
  amrap: boolean;
  /** Whether the weight is the load added to the body weight, as on a bodyweight lift (#1613). */
  addsLoad: boolean;
  /** The logged set in words, e.g. "225 lbs × 5"; absent while the set is still to log. */
  logged?: string;
  weight: string;
  reps: string;
  onChange: (field: 'weight' | 'reps', value: string) => void;
  onLog: () => void;
  send: SendState;
};

/**
 * One working set (#3054): its plan, then its weight and reps to log, or what was logged. A failed
 * Log keeps the typed values on screen with the reason and a Retry, which sends the same set again.
 */
export function SetRow({ label, planned, amrap, addsLoad, logged, weight, reps, onChange, onLog, send }: Props) {
  const { theme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const sending = send.status === 'sending';
  const weightName = addsLoad ? 'Added weight (lbs)' : 'Weight (lbs)';
  return (
    <View style={styles.row} testID={`set-row-${label}`}>
      <Text style={styles.heading}>
        {label}
        {amrap ? <Text style={styles.amrap}> · AMRAP, as many reps as possible</Text> : null}
      </Text>
      <Text style={styles.planned}>Planned: {planned}</Text>
      {logged !== undefined ? (
        <Text style={styles.logged} accessibilityLiveRegion="polite">
          ✓ Logged {logged}
        </Text>
      ) : (
        <>
          <View style={styles.fields}>
            <View style={styles.field}>
              <Text style={styles.fieldLabel}>{weightName}</Text>
              <TextInput
                accessibilityLabel={`${label} ${weightName.toLowerCase()}`}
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
                accessibilityLabel={`${label} reps`}
                inputMode="numeric"
                keyboardType="number-pad"
                editable={!sending}
                onChangeText={(text) => onChange('reps', text)}
                onSubmitEditing={onLog}
                style={styles.input}
                value={reps}
              />
            </View>
          </View>
          {send.status === 'failed' ? (
            <>
              <Text accessibilityRole="alert" style={styles.error}>
                {send.message}
              </Text>
              <Button label={`Retry ${label.toLowerCase()}`} onPress={onLog} />
            </>
          ) : (
            <Button label={sending ? `Logging ${label.toLowerCase()}…` : `Log ${label.toLowerCase()}`} disabled={sending} onPress={onLog} />
          )}
        </>
      )}
    </View>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    row: { gap: 8, paddingVertical: 12, borderTopWidth: 1, borderTopColor: theme.colorBorder },
    heading: { fontSize: 16, fontWeight: '600', color: theme.colorText },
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
    error: { fontSize: 14, color: theme.colorErrorText },
  });
}
