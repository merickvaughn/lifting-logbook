import { stageName, stageRestText } from '@lifting-logbook/core';
import type { SetStyle } from '@lifting-logbook/types';
import { SET_STRUCTURE_LIMITS } from '@lifting-logbook/types/values';
import { addStage, type StageEntries, type StageEntry } from '@lifting-logbook/view-models/logger';
import { useMemo } from 'react';
import { Alert, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { useTheme, type Theme } from '../theme';

/**
 * What a drop and a rest-pause are, said when the lifter adds one, in the web's words
 * (`STAGE_HINT`, #2183, #2673).
 */
export const STAGE_HINT =
  'A drop is more reps at a lighter weight; a rest-pause is more reps at the same weight after a short rest. A set takes drops or rest-pauses, not both.';

type Props = {
  /** The set the stages belong to, lift first: "Squat set 3", which names every control. */
  setName: string;
  entries: StageEntries;
  /** The set's weight field: a new drop starts under it, and a rest-pause stage is at it. */
  setWeight: string;
  /** The lift's increment, which a new drop starts under the stage before it by. */
  increment: number;
  disabled: boolean;
  onChange: (entries: StageEntries) => void;
};

/**
 * A working set's later stages (#1741, #3107), as the web logger's `StageRows` has them: a row per
 * stage named by its style and numbered from 1 ("Drop 1", "Rest-pause 1", #2637), each with its
 * reps, a drop's own weight, and a Remove. One link adds a stage: with none yet it asks which (a
 * drop or a rest-pause, with what each is), after that it adds one of the set's own style, since a
 * set takes one style. A link rather than a button, so a workout's many sets aren't buried under
 * one more full-width button each.
 */
export function StageRows({ setName, entries, setWeight, increment, disabled, onChange }: Props) {
  const { theme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const { setStyle, stages } = entries;

  const add = (style: SetStyle) => onChange({ setStyle: style, stages: [...stages, addStage(style, stages, setWeight, increment)] });
  const change = (i: number, patch: Partial<StageEntry>) =>
    onChange({ setStyle, stages: stages.map((s, j) => (j === i ? { ...s, ...patch } : s)) });
  const remove = (i: number) => {
    const rest = stages.filter((_, j) => j !== i);
    onChange(rest.length > 0 ? { setStyle, stages: rest } : { setStyle: null, stages: [] });
  };
  const ask = () =>
    Alert.alert('Add a drop or a rest-pause?', STAGE_HINT, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Rest-pause', onPress: () => add('rest_pause') },
      { text: 'Drop', onPress: () => add('drop') },
    ]);

  const rowName = (i: number) => stageName(setStyle === 'rest_pause' ? 'rest_pause' : 'drop', i);
  const full = stages.length >= SET_STRUCTURE_LIMITS.MAX_STAGES;
  const addLabel =
    setStyle === null ? 'Add a drop or rest-pause' : setStyle === 'drop' ? 'Add a drop' : 'Add a rest-pause';
  return (
    <View style={styles.stages} accessibilityLabel={`${setName} stages`}>
      {stages.map((stage, i) => {
        const label = rowName(i);
        const n = label.toLowerCase();
        return (
          <View key={stage.id} style={styles.stage}>
            <Text style={styles.stageLabel}>
              {label}
              {setStyle === 'rest_pause' && stage.restSeconds !== undefined ? (
                <Text style={styles.muted}> · {stageRestText(stage.restSeconds)} rest, at {setWeight || '0'} lbs</Text>
              ) : null}
            </Text>
            <View style={styles.fields}>
              {setStyle === 'rest_pause' ? null : (
                <View style={styles.field}>
                  <Text style={styles.fieldLabel}>Weight (lbs)</Text>
                  <TextInput
                    accessibilityLabel={`${setName} ${n} weight in lbs`}
                    inputMode="decimal"
                    keyboardType="decimal-pad"
                    editable={!disabled}
                    onChangeText={(text) => change(i, { weight: text })}
                    style={styles.input}
                    value={stage.weight}
                  />
                </View>
              )}
              <View style={styles.field}>
                <Text style={styles.fieldLabel}>Reps</Text>
                <TextInput
                  accessibilityLabel={`${setName} ${n} reps`}
                  inputMode="numeric"
                  keyboardType="number-pad"
                  editable={!disabled}
                  onChangeText={(text) => change(i, { reps: text })}
                  style={styles.input}
                  value={stage.reps}
                />
              </View>
            </View>
            <Link label={`Remove ${n}`} accessibilityLabel={`Remove ${setName} ${n}`} disabled={disabled} onPress={() => remove(i)} styles={styles} />
          </View>
        );
      })}
      {full ? null : (
        <Link
          label={`+ ${addLabel}`}
          accessibilityLabel={`${addLabel} to ${setName}`}
          disabled={disabled}
          onPress={() => (setStyle === null ? ask() : add(setStyle))}
          styles={styles}
        />
      )}
    </View>
  );
}

/** A text button at least 48 dp tall, for the stage controls under a set's fields. */
function Link({
  label,
  accessibilityLabel,
  disabled,
  onPress,
  styles,
}: {
  label: string;
  accessibilityLabel: string;
  disabled: boolean;
  onPress: () => void;
  styles: ReturnType<typeof makeStyles>;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={styles.link}
    >
      <Text style={disabled ? styles.linkDisabled : styles.linkText}>{label}</Text>
    </Pressable>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    stages: { gap: 4 },
    stage: { gap: 4, paddingLeft: 12, borderLeftWidth: 2, borderLeftColor: theme.colorBorder },
    stageLabel: { fontSize: 14, fontWeight: '600', color: theme.colorText },
    muted: { fontWeight: '400', color: theme.colorTextMuted },
    fields: { flexDirection: 'row', gap: 12 },
    field: { flex: 1, gap: 4 },
    fieldLabel: { fontSize: 14, color: theme.colorText },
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
    link: { minHeight: 48, justifyContent: 'center', alignSelf: 'flex-start' },
    linkText: { fontSize: 16, fontWeight: '600', color: theme.colorAccentText, textDecorationLine: 'underline' },
    linkDisabled: { fontSize: 16, color: theme.colorTextMuted },
  });
}
