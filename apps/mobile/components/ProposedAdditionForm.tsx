import { PROPOSED_ADDITION_LIMITS } from '@lifting-logbook/types/values';
import { type ProposedLiftChoice } from '@lifting-logbook/view-models/proposedAdditions';
import { useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { useTheme, type Theme } from '../theme';
import { Button } from './Button';
import { LiftSearch } from './LiftSearch';
import { TextField } from './TextField';

/** What the form edits: the lift as stored, its name, the program's id or null, the day or null. */
export type ProposedDraft = {
  lift: string;
  liftName: string;
  programId: string | null;
  day: number | null;
  note: string;
};

/** A program's saved days, while they're read, once read, or when they couldn't be. */
export type ProgramDays = { status: 'loading' } | { status: 'loaded'; days: number[] } | { status: 'error' };

type Props = {
  /** Names the form's fields for a screen reader: "New" or "Edit Face Pull". */
  name: string;
  initial: ProposedDraft;
  liftChoices: readonly ProposedLiftChoice[];
  programs: readonly { id: string; name: string }[];
  /** The days of a program as read so far; undefined before `readDays` is asked for them. */
  daysOf: (programId: string) => ProgramDays | undefined;
  /** Reads a program's days, once; the form asks whenever the draft names a program. */
  readDays: (programId: string) => void;
  submitLabel: string;
  busy: boolean;
  onSubmit: (draft: ProposedDraft) => void;
  onCancel: () => void;
};

/**
 * Adding or editing a proposed addition on the phone (#2881): a lift found by searching, a
 * program or none, one of that program's saved days or any day, and a note. A select of every
 * catalog lift would be too long to scroll, so the lift is searched for by name.
 */
export function ProposedAdditionForm({
  name,
  initial,
  liftChoices,
  programs,
  daysOf,
  readDays,
  submitLabel,
  busy,
  onSubmit,
  onCancel,
}: Props) {
  const { theme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const [draft, setDraft] = useState<ProposedDraft>(initial);
  // An entry listed under "A deleted program" names a program that's gone: its days can't be read,
  // and the form asks for another program or none.
  const deleted = draft.programId !== null && !programs.some((p) => p.id === draft.programId);
  useEffect(() => {
    if (draft.programId !== null && !deleted) readDays(draft.programId);
  }, [draft.programId, deleted, readDays]);
  const days = draft.programId === null ? null : (daysOf(draft.programId) ?? { status: 'loading' as const });
  // The entry's own day stays offered under its own program: while the days are read, if they
  // can't be, and if the program was saved without it since. An edit that keeps the place doesn't
  // send it (as on web), so the API doesn't check it again.
  const ownDay = draft.programId !== null && draft.programId === initial.programId ? initial.day : null;
  const dayChoices =
    days?.status === 'loaded'
      ? ownDay === null || days.days.includes(ownDay)
        ? days.days
        : [...days.days, ownDay].sort((a, b) => a - b)
      : ownDay === null
        ? []
        : [ownDay];

  // Any other day the newly read program doesn't have is dropped, so the API isn't sent a day it refuses.
  useEffect(() => {
    if (days?.status === 'loaded' && draft.day !== null && draft.day !== ownDay && !days.days.includes(draft.day)) {
      setDraft((d) => ({ ...d, day: null }));
    }
  }, [days, draft.day, ownDay]);

  const programChoices: { id: string | null; label: string }[] = [
    { id: null, label: 'No program' },
    ...programs.map((p) => ({ id: p.id, label: p.name })),
  ];

  return (
    <View style={styles.form} accessibilityLabel={`${name} proposed addition`}>
      <View style={styles.section}>
        <LiftSearch
          label="Lift"
          accessibilityLabel={`${name} lift`}
          options={liftChoices}
          value={draft.lift}
          fallbackName={draft.liftName}
          disabled={busy}
          onChange={(lift, liftName) => setDraft({ ...draft, lift, liftName })}
        />
      </View>

      <Text style={styles.label}>Program</Text>
      {programs.length === 0 ? (
        <Text style={styles.text}>You have no custom programs yet. You can make one in the program editor on the web.</Text>
      ) : null}
      {deleted ? <Text style={styles.text}>Its program was deleted. Choose another program, or No program.</Text> : null}
      <View accessibilityRole="radiogroup" accessibilityLabel={`${name} program`} style={styles.group}>
        {programChoices.map((c) => (
          <Option
            key={c.id ?? 'none'}
            label={c.label}
            checked={draft.programId === c.id}
            onPress={() => {
              // Tapping the chosen program again keeps the day picked under it, and retries its
              // days if reading them failed (`readDays` does nothing once they're read).
              if (c.id === draft.programId) {
                if (c.id !== null) readDays(c.id);
                return;
              }
              setDraft({ ...draft, programId: c.id, day: c.id === initial.programId ? initial.day : null });
            }}
            styles={styles}
          />
        ))}
      </View>

      {draft.programId !== null && !deleted ? (
        <>
          <Text style={styles.label}>Day</Text>
          {days?.status === 'loading' ? <Text style={styles.text}>Reading the program’s days…</Text> : null}
          {days?.status === 'error' ? (
            <Text style={styles.text}>Couldn’t read this program’s days, so only its current day can be kept. Choose the program again to retry.</Text>
          ) : null}
          <View accessibilityRole="radiogroup" accessibilityLabel={`${name} day`} style={styles.group}>
            {[null, ...dayChoices].map((d) => (
              <Option
                key={d ?? 'any'}
                label={d === null ? 'Any day' : `Day ${d}`}
                checked={draft.day === d}
                onPress={() => setDraft({ ...draft, day: d })}
                styles={styles}
              />
            ))}
          </View>
        </>
      ) : null}

      <View style={styles.section}>
        <TextField
          label="Note"
          accessibilityLabel={`${name} note`}
          maxLength={PROPOSED_ADDITION_LIMITS.MAX_NOTE_LENGTH}
          multiline
          onChangeText={(note) => setDraft({ ...draft, note })}
          placeholder="Optional"
          value={draft.note}
        />
      </View>

      <Button label={submitLabel} disabled={busy || draft.lift === ''} onPress={() => onSubmit(draft)} />
      <Button label="Cancel" variant="secondary" disabled={busy} onPress={onCancel} />
    </View>
  );
}

type Styles = ReturnType<typeof makeStyles>;

/** A radio button at least 48 dp tall, ticked in words and a mark. */
function Option({
  label,
  checked,
  onPress,
  styles,
}: {
  label: string;
  checked: boolean;
  onPress: () => void;
  styles: Styles;
}) {
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityLabel={label}
      accessibilityState={{ checked }}
      onPress={onPress}
      style={[styles.option, checked ? styles.optionChecked : null]}
    >
      <Text style={styles.optionText}>
        {checked ? '● ' : '○ '}
        {label}
      </Text>
    </Pressable>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    form: { gap: 8 },
    // As the shared lift search and note field draw their labels.
    label: { fontSize: 14, fontWeight: '600', color: theme.colorText, marginTop: 8 },
    text: { fontSize: 14, color: theme.colorText },
    section: { marginTop: 8 },
    group: { gap: 6 },
    option: {
      minHeight: 48,
      justifyContent: 'center',
      borderWidth: 1,
      borderColor: theme.colorBorderStrong,
      borderRadius: 8,
      paddingHorizontal: 12,
    },
    optionChecked: { borderColor: theme.colorAccentMark, backgroundColor: theme.colorAccentSoft },
    optionText: { fontSize: 16, color: theme.colorText },
  });
}
