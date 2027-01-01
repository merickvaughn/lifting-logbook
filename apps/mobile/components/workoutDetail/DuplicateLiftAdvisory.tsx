import { duplicateLiftFailed, duplicateLiftQuestion } from '@lifting-logbook/view-models';
import { Text, View } from 'react-native';

import { useApiClient } from '../../api';
import { useTheme } from '../../theme';
import { Button } from '../Button';
import { Card } from '../Card';
import { ErrorText } from '../ErrorText';
import { useWorkoutWrite } from './useWorkoutWrite';

type Props = {
  program: string;
  macrocycleNum: number;
  /** The macrocycle's stable id, sent with the write (#1198). */
  macrocycleId: string | undefined;
  workoutNum: number;
  /** The lifts the workout lists twice: the stored `lift`, which the answer is saved under, and its name. */
  lifts: readonly { lift: string; name: string }[];
  /** Reads the workout again after an answer, saying what it did, or after the API said its macrocycle changed. */
  onChanged: (said?: string) => void;
};

/**
 * The web's duplicate-lift advisory (`DuplicateLiftAdvisory`, #1109) on the phone (#3438): Combine a
 * lift the workout lists twice into one, or Leave it as it is. The answer is saved as a lift override,
 * so it sticks for the workout and the API stops listing the lift as a duplicate.
 */
export function DuplicateLiftAdvisory({ program, macrocycleNum, macrocycleId, workoutNum, lifts, onChanged }: Props) {
  const client = useApiClient();
  const { theme } = useTheme();
  const { busy, error, run } = useWorkoutWrite('upsertLiftOverride', onChanged);

  const answer = (lift: string, name: string, action: 'combine' | 'keep') =>
    run(
      () => client.upsertLiftOverride(program, macrocycleNum, workoutNum, { action, lift }, macrocycleId),
      duplicateLiftFailed(name),
      () => (action === 'combine' ? `${name} combined into one.` : `${name} left as it is.`),
    );

  if (lifts.length === 0) return null;
  return (
    <Card testID="duplicate-lifts" style={{ gap: 12 }}>
      {lifts.map(({ lift, name }) => (
        <View key={lift} style={{ gap: 8 }}>
          <Text style={{ fontSize: 15, color: theme.colorText }}>{duplicateLiftQuestion(name)}</Text>
          <Button label={`Combine ${name}`} disabled={busy} onPress={() => answer(lift, name, 'combine')} />
          <Button label={`Leave ${name} as-is`} variant="secondary" disabled={busy} onPress={() => answer(lift, name, 'keep')} />
        </View>
      ))}
      <ErrorText text={error} />
    </Card>
  );
}
