import { useEffect, useState } from 'react';
import { rescheduleWorkout } from '@/lib/client-api';
import { logClientError } from '@/lib/log-client-error';
import { browserNavigation, followMovedMacrocycle, writeFailureMessage } from '@/lib/macrocycleUrl';
import type { DraftWorkout } from './workoutDraftStorage';

/**
 * The workout's date: the scheduled `date` until the lifter changes it. Sets log at the date shown;
 * a logged workout (`isReadOnly`) is rescheduled at once, reloaded when that succeeds, and put back
 * with the reason when it fails.
 */
export function useWorkoutDate(workout: DraftWorkout, date: string, isReadOnly: boolean) {
  const [effectiveDate, setEffectiveDate] = useState(date);
  useEffect(() => { setEffectiveDate(date); }, [date]);
  // A failed date change on a logged workout: it's put back, and this says why.
  const [error, setError] = useState<string | null>(null);

  return {
    date: effectiveDate,
    error,
    change(newDate: string) {
      const prevDate = effectiveDate;
      setEffectiveDate(newDate);
      setError(null);
      if (!isReadOnly) return;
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
