import { groupLiftOptions, storedLiftLabel, type CustomLiftName } from '@lifting-logbook/view-models/groupsEditor';
import { matchingLifts } from '@lifting-logbook/view-models/proposedAdditions';
import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { useTheme, type Theme } from '../theme';
import { Button } from './Button';

/** How many matches the search lists at once. */
const MATCHES = 8;

type Props = {
  /** Names the field for a screen reader: "Lift 2". */
  label: string;
  /** The lift as stored: a catalog lift's name or a custom lift's id; empty when none is chosen. */
  value: string;
  /** The name the API showed for `value`. */
  storedName: string;
  customLifts: readonly CustomLiftName[];
  onChange: (lift: string, name: string) => void;
  /** What to fix about this lift, shown under it and announced. */
  error?: string | null;
  disabled?: boolean;
};

/**
 * A lift of a complex or saved group (#3161), the phone's form of web's lift select in Settings →
 * Groups: the chosen lift by name with Change, or a search over the catalog's lifts and the
 * lifter's custom ones, since a list of every catalog lift is too long to scroll. A stored lift the
 * search doesn't offer, such as a custom lift deleted since, is named as web names it.
 */
export function LiftSearch({ label, value, storedName, customLifts, onChange, error, disabled }: Props) {
  const { theme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const options = useMemo(() => groupLiftOptions(customLifts), [customLifts]);
  const [query, setQuery] = useState('');
  const matches = useMemo(() => matchingLifts(options, query, MATCHES), [options, query]);
  const hasError = error !== undefined && error !== null && error !== '';

  const chosen =
    value === '' ? null : (options.find((o) => o.value === value)?.label ?? storedLiftLabel(value, storedName, customLifts));

  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      {chosen !== null ? (
        <View style={styles.chosen}>
          <Text style={styles.value}>{chosen}</Text>
          <Button
            label="Change"
            accessibilityLabel={`Change ${label.toLowerCase()}, ${chosen}`}
            variant="secondary"
            disabled={disabled}
            onPress={() => onChange('', '')}
          />
        </View>
      ) : (
        <>
          <TextInput
            accessibilityLabel={`${label}, search by name`}
            autoCorrect={false}
            editable={!disabled}
            onChangeText={setQuery}
            placeholder="Type part of its name"
            placeholderTextColor={theme.colorTextMuted}
            style={[styles.input, hasError ? styles.inputError : null]}
            value={query}
          />
          {query.trim() !== '' && matches.length === 0 ? <Text style={styles.text}>No lift matches.</Text> : null}
          {matches.map((m) => (
            <Pressable
              key={m.value}
              accessibilityRole="button"
              accessibilityLabel={m.label}
              disabled={disabled}
              onPress={() => {
                onChange(m.value, m.label);
                setQuery('');
              }}
              style={styles.option}
            >
              <Text style={styles.optionText}>{m.label}</Text>
            </Pressable>
          ))}
        </>
      )}
      {hasError ? (
        <Text accessibilityRole="alert" style={styles.error}>
          {error}
        </Text>
      ) : null}
    </View>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    field: { gap: 6 },
    label: { fontSize: 14, fontWeight: '600', color: theme.colorText },
    text: { fontSize: 14, color: theme.colorText },
    value: { flex: 1, fontSize: 16, fontWeight: '600', color: theme.colorText },
    chosen: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    input: {
      minHeight: 48,
      borderWidth: 1,
      borderColor: theme.colorBorderField,
      borderRadius: 8,
      paddingHorizontal: 12,
      fontSize: 16,
      color: theme.colorText,
    },
    inputError: { borderColor: theme.colorErrorText },
    option: {
      minHeight: 48,
      justifyContent: 'center',
      borderWidth: 1,
      borderColor: theme.colorBorderStrong,
      borderRadius: 8,
      paddingHorizontal: 12,
    },
    optionText: { fontSize: 16, color: theme.colorText },
    error: { fontSize: 14, color: theme.colorErrorText },
  });
}
