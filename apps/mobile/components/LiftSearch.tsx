import { liftMatchesQuery, matchedSpelling } from '@lifting-logbook/view-models';
import { matchingLifts } from '@lifting-logbook/view-models/proposedAdditions';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Keyboard, Pressable, StyleSheet, Text, View } from 'react-native';

import { useTheme, type Theme } from '../theme';
import { Button } from './Button';
import { useShowView } from './Screen';
import { TextField } from './TextField';

/** How many matches the search lists at once. */
const MATCHES = 8;

/** A lift the search offers: as stored (a catalog lift's name or a custom lift's id), and its name. */
export type LiftOption = { value: string; label: string };

type Props = {
  /** The field's label, which also names it for a screen reader: "Lift 2". */
  label: string;
  /** What a screen reader calls the search box, when the label alone doesn't say whose it is. */
  accessibilityLabel?: string;
  /** The lifts the search offers. */
  options: readonly LiftOption[];
  /** The lift as stored; empty when none is chosen. */
  value: string;
  /** How to name a chosen lift the options don't include, such as a custom lift deleted since. */
  fallbackName: string;
  onChange: (lift: string, name: string) => void;
  /** What to fix about this lift, shown under it and announced. */
  error?: string | null;
  disabled?: boolean;
  /**
   * Match any spelling of a catalog lift (its id or an alias), so "RDL" finds Romanian Deadlift,
   * and show the spelling that matched, as the web's catalog pickers do (#2506, #2164).
   */
  matchSpellings?: boolean;
};

/**
 * A lift chosen by searching for it, since a list of every catalog lift is too long to scroll: the
 * chosen lift by name with Change, or a search over `options`. Used by a complex or saved group's
 * lifts (#3161), by a proposed addition (#2881, #3297) and by the lift editor's substitutions (#3523).
 */
export function LiftSearch({
  label,
  accessibilityLabel,
  options,
  value,
  fallbackName,
  onChange,
  error,
  disabled,
  matchSpellings = false,
}: Props) {
  const { theme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const [query, setQuery] = useState('');
  const matches = useMemo(
    () =>
      !matchSpellings
        ? matchingLifts(options, query, MATCHES)
        : query.trim() === ''
          ? []
          : // Each word may match any spelling, in any order, as `matchingLifts` matches labels.
            options
              .filter((o) => query.split(/\s+/).filter(Boolean).every((word) => liftMatchesQuery(o.label, word)))
              .slice(0, MATCHES),
    [options, query, matchSpellings],
  );
  const optionText = (label: string) => {
    const spelling = matchSpellings ? matchedSpelling(label, query) : undefined;
    return spelling ? `${label} (${spelling})` : label;
  };
  const hasError = error !== undefined && error !== null && error !== '';
  const field = useRef<View>(null);
  const showView = useShowView();
  // The matches open under the box, where the keyboard covers them: as they change, the screen
  // scrolls the box and its matches up into sight.
  useEffect(() => {
    if (query.trim() !== '' && field.current) showView(field.current);
  }, [query, matches.length, showView]);

  const chosen = value === '' ? null : (options.find((o) => o.value === value)?.label ?? fallbackName);

  return (
    <View ref={field} style={styles.field}>
      {chosen !== null ? (
        <>
          <Text style={styles.label}>{label}</Text>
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
          {hasError ? (
            <Text accessibilityRole="alert" style={styles.error}>
              {error}
            </Text>
          ) : null}
        </>
      ) : (
        <>
          <TextField
            label={label}
            accessibilityLabel={`${accessibilityLabel ?? label}, search by name`}
            autoCorrect={false}
            editable={!disabled}
            onChangeText={setQuery}
            placeholder="Type part of its name"
            value={query}
            error={error}
          />
          {query.trim() !== '' && matches.length === 0 ? <Text style={styles.text}>No lift matches.</Text> : null}
          {matches.map((m) => (
            <Pressable
              key={m.value}
              accessibilityRole="button"
              accessibilityLabel={optionText(m.label)}
              disabled={disabled}
              onPress={() => {
                // The search box goes away once a lift is chosen; without this, Android hands its
                // focus and the keyboard to another field, where the next keystroke would land.
                Keyboard.dismiss();
                onChange(m.value, m.label);
                setQuery('');
              }}
              style={styles.option}
            >
              <Text style={styles.optionText}>{optionText(m.label)}</Text>
            </Pressable>
          ))}
        </>
      )}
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
