import { SAVED_GROUP_LIMITS } from '@lifting-logbook/types/values';
import {
  groupLiftOptions,
  newGroupLift,
  savedGroupKindLabel,
  storedLiftLabel,
  type CustomLiftName,
  type SavedGroupDraft,
  type SavedGroupField,
} from '@lifting-logbook/view-models/groupsEditor';
import { useMemo, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { useTheme, type Theme } from '../theme';
import { Button } from './Button';
import { LiftSearch } from './LiftSearch';
import { TextField } from './TextField';
import { useShowField } from './useShowField';

type Props = {
  /** The form's heading: "New group" or "Edit Arms". */
  title: string;
  initial: SavedGroupDraft;
  customLifts: readonly CustomLiftName[];
  busy: boolean;
  /** What the last save attempt refused, and the field it is about. */
  error: { message: string; field?: string } | null;
  /** Called on every change to the draft, so a refusal of the last save doesn't outlive what it was about. */
  onEdit: () => void;
  onSubmit: (draft: SavedGroupDraft) => void;
  onCancel: () => void;
};

/**
 * A saved superset or circuit's form on the phone (#3161), as web's (#1742): a name and its lifts
 * in turn, two for a superset, three or more for a circuit. The draft is checked by
 * `savedGroupRequestOf`, shared with web, when saved.
 */
export function SavedGroupForm({ title, initial, customLifts, busy, error, onEdit, onSubmit, onCancel }: Props) {
  const { theme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const liftOptions = useMemo(() => groupLiftOptions(customLifts), [customLifts]);
  const [draft, setDraft] = useState<SavedGroupDraft>(initial);
  // Each lift row keeps its key when an earlier row is removed, so a half-typed search stays with its lift.
  const nextKey = useRef(initial.lifts.length);
  const [keys, setKeys] = useState(() => initial.lifts.map((_, i) => i));
  const at = (field: SavedGroupField) => (error?.field === field ? error.message : null);
  const refFor = useShowField(error);

  function edit(change: (d: SavedGroupDraft) => SavedGroupDraft) {
    setDraft(change);
    onEdit();
  }

  return (
    <View style={styles.form}>
      <Text accessibilityRole="header" style={styles.heading}>
        {title}
      </Text>
      <View ref={refFor('name')}>
        <TextField
          label="Group name"
          value={draft.name}
          maxLength={SAVED_GROUP_LIMITS.MAX_NAME_LENGTH}
          editable={!busy}
          onChangeText={(name) => edit((d) => ({ ...d, name }))}
          error={at('name')}
        />
      </View>
      {/* Announced as lifts are added or removed, since it changes with no other cue. */}
      <Text accessibilityLiveRegion="polite" style={styles.kind}>
        {savedGroupKindLabel(draft.lifts.length)}
      </Text>
      {draft.lifts.map((l, i) => (
        <View key={keys[i]} ref={refFor(`lift-${i}`)} style={styles.lift}>
          <LiftSearch
            label={`Group lift ${i + 1}`}
            options={liftOptions}
            value={l.lift}
            fallbackName={storedLiftLabel(l.lift, l.name, customLifts)}
            disabled={busy}
            onChange={(lift, name) =>
              edit((d) => ({ ...d, lifts: d.lifts.map((x, j) => (j === i ? { lift, name } : x)) }))
            }
            error={at(`lift-${i}`)}
          />
          <Button
            label="Remove"
            accessibilityLabel={`Remove group lift ${i + 1}`}
            variant="secondary"
            disabled={busy || draft.lifts.length <= SAVED_GROUP_LIMITS.MIN_LIFTS}
            onPress={() => {
              setKeys((k) => k.filter((_, j) => j !== i));
              edit((d) => ({ ...d, lifts: d.lifts.filter((_, j) => j !== i) }));
            }}
          />
        </View>
      ))}
      <Button
        label="Add lift to group"
        variant="secondary"
        disabled={busy || draft.lifts.length >= SAVED_GROUP_LIMITS.MAX_LIFTS}
        onPress={() => {
          setKeys((k) => [...k, nextKey.current++]);
          edit((d) => ({ ...d, lifts: [...d.lifts, newGroupLift()] }));
        }}
      />
      {error && error.field === undefined ? (
        <View ref={refFor()}>
          <Text accessibilityRole="alert" style={styles.error}>
            {error.message}
          </Text>
        </View>
      ) : null}
      <Button label={busy ? 'Saving…' : 'Save group'} disabled={busy} onPress={() => onSubmit(draft)} />
      <Button label="Cancel" variant="secondary" disabled={busy} onPress={onCancel} />
    </View>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    form: { gap: 12 },
    heading: { fontSize: 18, fontWeight: 'bold', color: theme.colorTextHeading },
    kind: { fontSize: 14, color: theme.colorTextMuted },
    lift: { gap: 8, paddingTop: 8, borderTopWidth: 1, borderTopColor: theme.colorBorder },
    error: { fontSize: 14, color: theme.colorErrorText },
  });
}
