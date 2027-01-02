import {
  MOVED_MAXES_NOT_ASKED,
  MOVE_LOGGED_WORKOUT_FAILED,
  USE_LOGGED_WORKOUT_HINT,
  USE_LOGGED_WORKOUT_LABEL,
  loggedWorkoutChoice,
  moveLoggedWorkoutConfirm,
  setCount,
  type LoggedWorkout,
} from '@lifting-logbook/view-models';
import { formatDay } from '@lifting-logbook/view-models/scheduleSettings';
import { useRef, useState } from 'react';
import { Alert, Text, View } from 'react-native';

import { useApiClient } from '../../api';
import { useTheme } from '../../theme';
import { Button } from '../Button';
import { ErrorText } from '../ErrorText';
import { RadioOption } from '../RadioOption';
import { useWorkoutWrite, type WorkoutWrites } from './useWorkoutWrite';

type Props = {
  program: string;
  macrocycleNum: number;
  /** The macrocycle's stable id, sent with the write (#1198). */
  macrocycleId: string;
  workoutNum: number;
  /** Newest first, each saying which macrocycle it belongs to now. */
  workouts: readonly LoggedWorkout[];
  /** The screen's writes: one at a time, and what each did said on the screen. */
  writes: WorkoutWrites;
};

/**
 * The web's Use a workout you already logged (`UseLoggedWorkout`, #2790) on the phone (#3438): on an
 * empty workout of the current macrocycle, moves a non-cycle workout or another macrocycle's workout
 * into it, after a confirmation that says where it belongs now. The phone reads the workout again
 * afterwards rather than asking about each lift's training max as the web's logger does, which the
 * phone doesn't yet (#3300), and its hint says so.
 */
export function UseLoggedWorkout({ program, macrocycleNum, macrocycleId, workoutNum, workouts, writes }: Props) {
  const client = useApiClient();
  const { theme } = useTheme();
  const [open, setOpen] = useState(false);
  // Kept by workout, not by place: a read after a write can reorder or shorten the list, and the
  // first one is chosen when the one picked has gone.
  const [picked, setPicked] = useState<string | undefined>(undefined);
  const chosen = workouts.find((w) => workoutKey(w) === picked) ?? workouts[0];
  const asking = useRef(false);
  const { busy, error, setError, run } = useWorkoutWrite('attachWorkout', writes);

  const move = (source: LoggedWorkout) =>
    run(
      () =>
        client.attachWorkout(
          program,
          macrocycleNum,
          workoutNum,
          { sourceMacrocycleId: source.macrocycleId, sourceWorkoutNum: source.workoutNum },
          macrocycleId,
        ),
      MOVE_LOGGED_WORKOUT_FAILED,
      () => {
        setOpen(false);
        return `Moved ${setCount(source.sets)} into workout ${workoutNum}.`;
      },
    );

  const confirm = () => {
    const source = chosen;
    // The form opens only with a workout to offer, so a missing one is a list read empty meanwhile.
    if (!source || asking.current) return;
    asking.current = true;
    const answered = () => {
      asking.current = false;
    };
    Alert.alert(
      'Move into this workout?',
      moveLoggedWorkoutConfirm(source, workoutNum, formatDay),
      [
        { text: 'Cancel', style: 'cancel', onPress: answered },
        {
          text: 'Move',
          onPress: () => {
            answered();
            move(source);
          },
        },
      ],
      { onDismiss: answered },
    );
  };

  return (
    <View testID="use-logged-workout" style={{ gap: 8 }}>
      {open ? (
        <View style={{ gap: 12 }}>
          <Text style={{ fontSize: 15, color: theme.colorText }}>{`${USE_LOGGED_WORKOUT_HINT} ${MOVED_MAXES_NOT_ASKED}`}</Text>
          {/* The label sits outside the group, which a screen reader names by it, as the skip reasons do. */}
          <Text style={{ fontSize: 14, fontWeight: '600', color: theme.colorText }}>Logged workout</Text>
          <View accessibilityRole="radiogroup" accessibilityLabel="Logged workout" style={{ gap: 8 }}>
            {workouts.map((w) => (
              <RadioOption
                key={workoutKey(w)}
                label={loggedWorkoutChoice(w, formatDay)}
                checked={w === chosen}
                disabled={busy}
                onPress={() => setPicked(workoutKey(w))}
              />
            ))}
          </View>
          <ErrorText text={error} />
          <Button
            label="Cancel"
            variant="secondary"
            disabled={busy}
            onPress={() => {
              setOpen(false);
              setError(undefined);
            }}
          />
          <Button label={busy ? 'Moving…' : 'Move into this workout'} disabled={busy} onPress={confirm} />
        </View>
      ) : (
        <Button label={USE_LOGGED_WORKOUT_LABEL} variant="secondary" onPress={() => setOpen(true)} />
      )}
    </View>
  );
}

function workoutKey(w: LoggedWorkout): string {
  return `${w.macrocycleId}:${w.workoutNum}`;
}
