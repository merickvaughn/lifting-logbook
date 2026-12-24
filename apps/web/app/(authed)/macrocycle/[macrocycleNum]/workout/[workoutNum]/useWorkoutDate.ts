import { useEffect, useRef, useState } from 'react';
import { rescheduleWorkout } from '@/lib/client-api';
import { logClientError } from '@/lib/log-client-error';
import { browserNavigation, followMovedMacrocycle, writeFailureMessage } from '@/lib/macrocycleUrl';
import type { DraftWorkout } from './workoutDraftStorage';

/**
 * How long the date stays unchanged before an unlogged workout is moved to it. Typing a year into
 * a date field changes the date at each digit (0002, 0020, 0202, 2025), and each would be sent.
 */
export const UNLOGGED_MOVE_DELAY_MS = 600;

/** The ways a workout's date change is kept. */
export type WorkoutDateMode =
  /** Every set is logged: the workout and its sets move at once, and the page reloads. */
  | 'logged'
  /** Nothing is logged yet: the workout moves to the date, so it's kept when the lifter leaves (#2971). */
  | 'unlogged'
  /** Some sets are logged: the date only dates the sets still to log. */
  | 'partly-logged';

/**
 * The workout's date: the scheduled `date` until the lifter changes it. Sets log at the date shown.
 * A logged workout is rescheduled at once, reloaded when that succeeds, and put back with the
 * reason when it fails. A workout with nothing logged is rescheduled once the date settles, and
 * `onMoved` runs when that succeeds, so the pages Back and Forward show read the new date; when it
 * fails, the date stays for this visit's sets and the reason is shown.
 */
export function useWorkoutDate(workout: DraftWorkout, date: string, mode: WorkoutDateMode, onMoved: () => void) {
  const [effectiveDate, setEffectiveDate] = useState(date);
  useEffect(() => { setEffectiveDate(date); }, [date]);
  // A failed date change: it's put back (logged) or not kept (unlogged), and this says why.
  const [error, setError] = useState<string | null>(null);

  // An unlogged workout's move waiting for the date to settle.
  const pending = useRef<{ date: string; timer: ReturnType<typeof setTimeout> } | null>(null);
  const latest = useRef({ workout, onMoved });
  latest.current = { workout, onMoved };

  function moveUnlogged(newDate: string): Promise<void> {
    const { program, macrocycleNum, macrocycleId, workoutNum } = latest.current.workout;
    return rescheduleWorkout(program, macrocycleNum, workoutNum, newDate, macrocycleId).then(
      () => latest.current.onMoved(),
      (err) => {
        logClientError('rescheduleWorkout', err, { program, macrocycleNum, workoutNum });
        if (followMovedMacrocycle(err)) return;
        setError(writeFailureMessage(err, 'The new date wasn’t saved, so the workout keeps its old one when you leave. Sets you log here use the date shown.'));
      },
    );
  }

  /** Sends the waiting move now, if there is one, and resolves when it's done. */
  function flush(): Promise<void> {
    const move = pending.current;
    if (!move) return Promise.resolve();
    clearTimeout(move.timer);
    pending.current = null;
    return moveUnlogged(move.date);
  }

  // Leaving the page before the date settles still moves the workout.
  // `flush` reads only refs, so the one from the first render does.
  useEffect(() => () => { void flush(); }, []);

  return {
    date: effectiveDate,
    error,
    flush,
    change(newDate: string) {
      const prevDate = effectiveDate;
      setEffectiveDate(newDate);
      setError(null);
      if (mode === 'unlogged') {
        if (pending.current) clearTimeout(pending.current.timer);
        // A cleared field isn't a date to move to.
        if (!/^\d{4}-\d{2}-\d{2}$/.test(newDate)) {
          pending.current = null;
          return;
        }
        pending.current = { date: newDate, timer: setTimeout(() => { void flush(); }, UNLOGGED_MOVE_DELAY_MS) };
        return;
      }
      if (mode !== 'logged') return;
      const { program, macrocycleNum, macrocycleId, workoutNum } = workout;
      rescheduleWorkout(program, macrocycleNum, workoutNum, newDate, macrocycleId).then(() => {
        // The sets moved to the new date, and a set's id carries its date (#1997), so the ids this
        // page holds are gone: reload for the new ones before a set is edited.
        browserNavigation.assign(window.location.pathname + window.location.search);
      }, (err) => {
        logClientError('rescheduleWorkout', err, { program, macrocycleNum, workoutNum });
        if (followMovedMacrocycle(err)) return;
        setEffectiveDate(prevDate);
        setError(writeFailureMessage(err, 'Failed to change the date. Try again.'));
      });
    },
  };
}
