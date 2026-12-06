import { useEffect, useState } from 'react';
import { rescheduleWorkout } from '@/lib/client-api';
import { logClientError } from '@/lib/log-client-error';
import { followMovedMacrocycle, writeFailureMessage } from '@/lib/macrocycleUrl';
import type { DraftWorkout } from './workoutDraftStorage';

/**
 * The workout's date: the scheduled `date` until the lifter changes it. Sets log at the date shown;
 * a logged workout (`isReadOnly`) is rescheduled at once, and put back with the reason when that
 * fails.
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
      rescheduleWorkout(program, macrocycleNum, workoutNum, newDate, macrocycleId).catch((err) => {
        logClientError('rescheduleWorkout', err, { program, macrocycleNum, workoutNum });
        if (followMovedMacrocycle(err)) return;
        setEffectiveDate(prevDate);
        setError(writeFailureMessage(err, 'Failed to change the date. Try again.'));
      });
    },
  };
}
