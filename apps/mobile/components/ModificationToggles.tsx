import type { LiftModificationResponse } from '@lifting-logbook/types';
import { useMemo, useState } from 'react';
import { Keyboard, StyleSheet, Text, View } from 'react-native';

import { useTheme, type Theme } from '../theme';
import { Button } from './Button';
import { Chip } from './Chip';
import { TextField } from './TextField';

type Modification = Pick<LiftModificationResponse, 'id' | 'name' | 'description'> & { takesAmount?: boolean };

type Props = {
  /** The lift the toggles are for, which names the group and its fields: "Squat". */
  liftName: string;
  /** The lift's modifications; `null` when their read failed, when the toggles hide. */
  modifications: readonly Modification[] | null;
  /** The ids on for the lift's next set. */
  active: readonly string[];
  onToggle: (id: string) => void;
  /** The amount field's text by id, for each modification on that takes one (#2157). */
  amounts: Readonly<Record<string, string>>;
  onAmountChange: (id: string, value: string) => void;
  /** Which max the lift plans from while an own-max toggle is on (`ownMaxNote`, #1153). */
  note: string | null;
  /**
   * Adds a modification of the lift by name (#1152); resolves with the reason it wasn't added, or
   * null once it is.
   */
  onAdd: (name: string) => Promise<string | null>;
};

/**
 * A lift's modification toggles on the phone (#1152, #3107), as the web logger's: a chip per
 * modification, on for the lift's next sets, with an amount field under each one on that takes one,
 * the description of each one on, and **+ Modification** to add one by name. They apply to the
 * sets not yet logged; a logged set keeps what it was logged with, and its Edit changes that.
 */
export function ModificationToggles({ liftName, modifications, active, onToggle, amounts, onAmountChange, note, onAdd }: Props) {
  const { theme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  if (modifications === null) {
    return <Text style={styles.muted}>Modifications didn’t load, so sets log without them.</Text>;
  }

  // Closing the name field with the keyboard up would move Android's focus to the next field,
  // a set's weight, and leave the keyboard open on it.
  function close() {
    Keyboard.dismiss();
    setAdding(false);
  }

  async function save() {
    const trimmed = name.trim();
    if (!trimmed) {
      setError('Enter a name.');
      return;
    }
    setSaving(true);
    const refused = await onAdd(trimmed);
    setSaving(false);
    if (refused !== null) {
      setError(refused);
      return;
    }
    setName('');
    setError(null);
    close();
  }

  const on = modifications.filter((m) => active.includes(m.id));
  return (
    <View style={styles.group} accessibilityLabel={`${liftName} modifications`}>
      {modifications.length > 0 ? (
        <>
          <Text style={styles.label}>Modifications for the next sets</Text>
          <View style={styles.chips}>
            {modifications.map((m) => (
              <Chip key={m.id} label={m.name} on={active.includes(m.id)} onPress={() => onToggle(m.id)} />
            ))}
          </View>
        </>
      ) : null}
      {on
        .filter((m) => m.takesAmount)
        .map((m) => (
          <TextField
            key={m.id}
            label={`${m.name} amount (lb)`}
            inputMode="decimal"
            keyboardType="decimal-pad"
            value={amounts[m.id] ?? ''}
            onChangeText={(text) => onAmountChange(m.id, text)}
          />
        ))}
      {on
        .filter((m) => m.description)
        .map((m) => (
          <Text key={m.id} style={styles.muted}>
            {m.name}: {m.description}
          </Text>
        ))}
      {note !== null ? (
        <Text accessibilityLiveRegion="polite" style={styles.muted}>
          {note}
        </Text>
      ) : null}
      {adding ? (
        <View style={styles.form}>
          <TextField label={`New ${liftName} modification`} placeholder="e.g. Paused" maxLength={100} value={name} onChangeText={setName} error={error} autoFocus />
          <Button label={saving ? 'Saving…' : 'Save modification'} disabled={saving} onPress={() => void save()} />
          <Button
            label="Cancel"
            accessibilityLabel="Cancel adding a modification"
            variant="secondary"
            disabled={saving}
            onPress={() => {
              close();
              setName('');
              setError(null);
            }}
          />
        </View>
      ) : (
        <Button label="+ Modification" accessibilityLabel={`Add a modification to ${liftName}`} variant="secondary" onPress={() => setAdding(true)} />
      )}
    </View>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    group: { gap: 8 },
    label: { fontSize: 14, fontWeight: '600', color: theme.colorTextMuted },
    chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    muted: { fontSize: 14, color: theme.colorTextMuted },
    form: { gap: 8 },
  });
}
