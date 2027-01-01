import { RESCHEDULE_FAILED, RESCHEDULE_HINT, rescheduledText } from '@lifting-logbook/view-models';
import { useState } from 'react';
import { Text, View } from 'react-native';

import { useApiClient } from '../../api';
import { dateKeyboard } from '../../lib/dateKeyboard';
import { dateError } from '../../lib/typedDate';
import { useTheme } from '../../theme';
import { Button } from '../Button';
import { ErrorText } from '../ErrorText';
import { TextField } from '../TextField';
import { useWorkoutWrite } from './useWorkoutWrite';

type Props = {
  program: string;
  macrocycleNum: number;
  /** The macrocycle's stable id, sent with the write (#1198). */
  macrocycleId: string | undefined;
  workoutNum: number;
  currentDate: string;
  /** Reads the workout again after the write, saying what it did, or after the API said its macrocycle changed. */
  onChanged: (said?: string) => void;
};

/**
 * The web's Reschedule on a workout's detail screen (`RescheduleForm`, #3438): a new day, typed as
 * `YYYY-MM-DD` as the phone's other date fields are, then Move. The lifts stay the same.
 */
export function RescheduleForm({ program, macrocycleNum, macrocycleId, workoutNum, currentDate, onChanged }: Props) {
  const client = useApiClient();
  const { theme } = useTheme();
  const [open, setOpen] = useState(false);
  const [newDate, setNewDate] = useState('');
  const { busy, error, setError, run } = useWorkoutWrite('rescheduleWorkout', onChanged);

  const typed = newDate.trim();
  const invalid = dateError(typed);
  const close = () => {
    setOpen(false);
    setNewDate('');
    setError(undefined);
  };
  const move = () =>
    run(
      () => client.rescheduleWorkout(program, macrocycleNum, workoutNum, typed, macrocycleId),
      RESCHEDULE_FAILED,
      () => {
        close();
        // The date at the top is the old one until the read lands.
        return rescheduledText(typed);
      },
    );

  const text = { fontSize: 15, color: theme.colorText } as const;
  return (
    <View testID="reschedule-form" style={{ gap: 8 }}>
      {open ? (
        <View style={{ gap: 12 }}>
          <Text style={text}>{RESCHEDULE_HINT}</Text>
          <Text style={text}>Current date: {currentDate}</Text>
          <TextField
            label="New date (YYYY-MM-DD)"
            value={newDate}
            onChangeText={setNewDate}
            error={invalid}
            keyboardType={dateKeyboard()}
            autoCorrect={false}
            autoCapitalize="none"
            editable={!busy}
          />
          <ErrorText text={error} />
          <Button label="Cancel" variant="secondary" disabled={busy} onPress={close} />
          <Button label={busy ? 'Moving…' : 'Move'} disabled={typed === '' || invalid !== null || busy} onPress={move} />
        </View>
      ) : (
        <Button label="Reschedule" variant="secondary" onPress={() => setOpen(true)} />
      )}
    </View>
  );
}
