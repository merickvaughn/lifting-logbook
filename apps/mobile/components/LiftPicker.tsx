import type { EquipmentItem } from '@lifting-logbook/types';
import { liftPickerOptions } from '@lifting-logbook/view-models/manageLifts';
import { useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import { useTheme, type Theme } from '../theme';
import { TextField } from './TextField';

type Props = {
  /** The lifts to offer, by name, in the order to list them. */
  catalog: readonly string[];
  /**
   * The lifter's equipment (#2289): lifts it allows are listed first, and the rest say what they
   * need. Undefined with no saved list, or when it couldn't be read: every lift is listed as it comes.
   */
  owned?: readonly EquipmentItem[] | undefined;
  /**
   * Saves the pick and, once it's saved, leaves the picker: the picker shows it saving and offers
   * no other pick meanwhile or after. A rejection shows {@link failureMessage}'s text, and picking
   * again tries again.
   */
  onPick: (lift: string) => Promise<void>;
  /** What to say when saving `lift` failed with `err`. */
  failureMessage: (lift: string, err: unknown) => string;
};

/**
 * Searching the lift catalog and picking one lift (#3168), as the web's Add Lift does: any
 * spelling matches ("rdl" finds Romanian Deadlift, #2117), and the lifts the lifter's equipment
 * allows come first. What a pick does is the caller's: Manage Lifts adds or swaps a lift.
 */
export function LiftPicker({ catalog, owned, onPick, failureMessage }: Props) {
  const { theme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const [query, setQuery] = useState('');
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const options = useMemo(() => liftPickerOptions(catalog, query, owned), [catalog, query, owned]);

  const pick = (lift: string) => {
    setPending(lift);
    setError(null);
    // A saved pick keeps every row disabled: the caller is leaving, and a second tap mustn't send another.
    onPick(lift).then(
      () => undefined,
      (err: unknown) => {
        setPending(null);
        setError(failureMessage(lift, err));
      },
    );
  };

  return (
    <View style={styles.picker}>
      <TextField
        label="Search lifts"
        value={query}
        onChangeText={setQuery}
        placeholder="Type part of its name"
        autoCorrect={false}
        autoCapitalize="none"
        returnKeyType="search"
      />
      {error === null ? null : (
        <Text accessibilityRole="alert" style={styles.error}>
          {error}
        </Text>
      )}
      <View accessibilityRole="list" accessibilityLabel="Lifts">
        {options.length === 0 ? <Text style={styles.muted}>No lifts match “{query.trim()}”.</Text> : null}
        {options.map(({ lift, needs }) => (
          <Pressable
            key={lift}
            accessibilityRole="button"
            accessibilityLabel={needs === '' ? lift : `${lift}, needs ${needs}`}
            accessibilityState={{ disabled: pending !== null, busy: pending === lift }}
            disabled={pending !== null}
            onPress={() => pick(lift)}
            style={({ pressed }) => [styles.row, pressed && { backgroundColor: theme.colorSurfaceAlt }]}
          >
            <View style={styles.rowText}>
              <Text style={styles.name}>{lift}</Text>
              {needs === '' ? null : <Text style={styles.muted}>Needs {needs}.</Text>}
            </View>
            {pending === lift ? <ActivityIndicator color={theme.colorAccent} accessibilityLabel={`Saving ${lift}`} /> : null}
          </Pressable>
        ))}
      </View>
    </View>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    picker: { gap: 12 },
    row: {
      minHeight: 48,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      paddingVertical: 12,
      paddingHorizontal: 4,
      borderBottomWidth: 1,
      borderColor: theme.colorBorder,
    },
    rowText: { flex: 1, gap: 2 },
    name: { fontSize: 16, color: theme.colorText },
    muted: { fontSize: 14, color: theme.colorTextMuted },
    error: { fontSize: 14, color: theme.colorErrorText },
  });
}
