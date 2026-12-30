import { COMPLEX_LIMITS } from '@lifting-logbook/types/values';
import {
  COMPLEX_TIMING_FIELDS,
  groupLiftOptions,
  newComplexComponent,
  storedLiftLabel,
  type ComplexDraft,
  type ComplexField,
  type CustomLiftName,
} from '@lifting-logbook/view-models/groupsEditor';
import { useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, Switch, Text, View } from 'react-native';

import { useTheme, type Theme } from '../theme';
import { Button } from './Button';
import { LiftSearch } from './LiftSearch';
import { TextField } from './TextField';
import { useShowField } from './useShowField';

type Props = {
  /** The form's heading and its fields' names: "New complex" or "Edit Bear". */
  title: string;
  initial: ComplexDraft;
  customLifts: readonly CustomLiftName[];
  busy: boolean;
  /** What the last save attempt refused, and the field it is about. */
  error: { message: string; field?: string } | null;
  /** Called on every change to the draft, so a refusal of the last save doesn't outlive what it was about. */
  onEdit: () => void;
  onSubmit: (draft: ComplexDraft) => void;
  onCancel: () => void;
};

/**
 * A complex's form on the phone (#3161), with the fields of web's Settings → Groups complex form
 * (#1495): a name, its lifts in order with reps, an optional training max (#1571) and optional
 * interval timing (#1556). The draft is checked by `complexRequestOf`, shared with web, when saved;
 * a refusal shows under the field it is about.
 */
export function ComplexForm({ title, initial, customLifts, busy, error, onEdit, onSubmit, onCancel }: Props) {
  const { theme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const liftOptions = useMemo(() => groupLiftOptions(customLifts), [customLifts]);
  const [draft, setDraft] = useState<ComplexDraft>(initial);
  // Each lift row keeps its key when an earlier row is removed, so a half-typed search stays with its lift.
  const nextKey = useRef(initial.components.length);
  const [keys, setKeys] = useState(() => initial.components.map((_, i) => i));
  const at = (field: ComplexField) => (error?.field === field ? error.message : null);
  const refFor = useShowField(error);

  function edit(change: (d: ComplexDraft) => ComplexDraft) {
    setDraft(change);
    onEdit();
  }

  function setComponent(index: number, patch: Partial<ComplexDraft['components'][number]>) {
    edit((d) => ({ ...d, components: d.components.map((c, i) => (i === index ? { ...c, ...patch } : c)) }));
  }

  return (
    <View style={styles.form}>
      <Text accessibilityRole="header" style={styles.heading}>
        {title}
      </Text>
      <View ref={refFor('name')}>
        <TextField
          label="Complex name"
          value={draft.name}
          maxLength={COMPLEX_LIMITS.MAX_NAME_LENGTH}
          editable={!busy}
          onChangeText={(name) => edit((d) => ({ ...d, name }))}
          error={at('name')}
        />
      </View>
      {draft.components.map((c, i) => (
        <View key={keys[i]} ref={refFor(`lift-${i}`, `reps-${i}`)} style={styles.component}>
          <LiftSearch
            label={`Lift ${i + 1}`}
            options={liftOptions}
            value={c.lift}
            fallbackName={storedLiftLabel(c.lift, c.name, customLifts)}
            disabled={busy}
            onChange={(lift, name) => setComponent(i, { lift, name })}
            error={at(`lift-${i}`)}
          />
          <TextField
            label={`Reps ${i + 1}`}
            value={c.reps}
            keyboardType="number-pad"
            editable={!busy}
            onChangeText={(reps) => setComponent(i, { reps })}
            error={at(`reps-${i}`)}
          />
          <Button
            label="Remove"
            accessibilityLabel={`Remove lift ${i + 1}`}
            variant="secondary"
            disabled={busy || draft.components.length <= COMPLEX_LIMITS.MIN_COMPONENTS}
            onPress={() => {
              setKeys((k) => k.filter((_, j) => j !== i));
              edit((d) => ({ ...d, components: d.components.filter((_, j) => j !== i) }));
            }}
          />
        </View>
      ))}
      <Button
        label="Add lift"
        variant="secondary"
        disabled={busy || draft.components.length >= COMPLEX_LIMITS.MAX_COMPONENTS}
        onPress={() => {
          setKeys((k) => [...k, nextKey.current++]);
          edit((d) => ({ ...d, components: [...d.components, newComplexComponent()] }));
        }}
      />
      <View ref={refFor('trainingMax')}>
        <TextField
          label="Training max (lbs), optional"
          value={draft.trainingMax}
          keyboardType="decimal-pad"
          editable={!busy}
          onChangeText={(trainingMax) => edit((d) => ({ ...d, trainingMax }))}
          error={at('trainingMax')}
        />
      </View>
      <Text style={styles.hint}>
        Left empty, the complex is planned from the lowest training max among its lifts. A program row’s percentages
        apply to whichever it uses.
      </Text>
      {/* The whole row is the switch, label included, as the program editor's switches are: the
          native switch alone is 46 by 27 dp, under the 48 dp a touch target needs. */}
      <Pressable
        accessibilityRole="switch"
        accessibilityLabel="Time each round, with rest between"
        accessibilityState={{ checked: draft.timed, disabled: busy }}
        disabled={busy}
        onPress={() => edit((d) => ({ ...d, timed: !d.timed }))}
        style={styles.switchRow}
      >
        <Text style={styles.switchLabel}>Time each round, with rest between</Text>
        <Switch
          importantForAccessibility="no-hide-descendants"
          accessibilityElementsHidden
          value={draft.timed}
          disabled={busy}
          onValueChange={(timed) => edit((d) => ({ ...d, timed }))}
          trackColor={{ true: theme.colorAccent, false: theme.colorBorderStrong }}
        />
      </Pressable>
      {draft.timed
        ? COMPLEX_TIMING_FIELDS.map(({ field, label }) => (
            <View key={field} ref={refFor(field)}>
              <TextField
                label={label}
                value={draft.timing[field]}
                keyboardType="number-pad"
                editable={!busy}
                onChangeText={(value) => edit((d) => ({ ...d, timing: { ...d.timing, [field]: value } }))}
                error={at(field)}
              />
            </View>
          ))
        : null}
      {error && error.field === undefined ? (
        <View ref={refFor()}>
          <Text accessibilityRole="alert" style={styles.error}>
            {error.message}
          </Text>
        </View>
      ) : null}
      <Button label={busy ? 'Saving…' : 'Save complex'} disabled={busy} onPress={() => onSubmit(draft)} />
      <Button label="Cancel" variant="secondary" disabled={busy} onPress={onCancel} />
    </View>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    form: { gap: 12 },
    heading: { fontSize: 18, fontWeight: 'bold', color: theme.colorTextHeading },
    component: {
      gap: 8,
      paddingTop: 8,
      borderTopWidth: 1,
      borderTopColor: theme.colorBorder,
    },
    hint: { fontSize: 14, color: theme.colorTextMuted },
    switchRow: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 48 },
    switchLabel: { flex: 1, fontSize: 16, color: theme.colorText },
    error: { fontSize: 14, color: theme.colorErrorText },
  });
}
