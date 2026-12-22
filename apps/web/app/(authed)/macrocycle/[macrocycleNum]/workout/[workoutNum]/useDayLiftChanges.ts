import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { occurrenceKey, type LiftData } from '@lifting-logbook/view-models';
import { upsertLiftOverride } from '@/lib/client-api';
import { logClientError } from '@/lib/log-client-error';
import { followMovedMacrocycle, writeFailureMessage } from '@/lib/macrocycleUrl';
import type { DraftWorkout } from './workoutDraftStorage';

/**
 * Which picker is open: Swap for a lift, + Lift, or + Group (#1744), which a lift's **Superset
 * with…** opens with that lift chosen (`startWith`, its occurrence key).
 */
export type DayPicker = { kind: 'swap'; lift: LiftData } | { kind: 'lift' } | { kind: 'group'; startWith?: string };

/**
 * Changes to the day's lifts (#1579): Swap, + Lift and + Group open one picker at a time; Remove
 * writes at once. Each change reloads the page with it. `clearLiftDrafts` clears the drafts of a
 * lift leaving the workout, which Finish workout no longer reaches. `liftName` is what to call a
 * stored `lift`, which can be an id (#1760).
 */
export function useDayLiftChanges(
  workout: DraftWorkout,
  clearLiftDrafts: (lift: LiftData) => void,
  liftName: (lift: string) => string,
) {
  const router = useRouter();
  const [picker, setPicker] = useState<DayPicker | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [error, setError] = useState<{ key: string; message: string } | null>(null);
  // The page reloading with a change just written: the lifts on screen are the old ones until it ends.
  const [refreshing, startRefresh] = useTransition();

  /** A change to the day's lifts was written: close its picker and reload the page with it. */
  function changed() {
    setPicker(null);
    startRefresh(() => router.refresh());
  }

  return {
    picker,
    refreshing,
    open: setPicker,
    close: () => setPicker(null),
    changed,
    /** Whether `lift` is being removed. */
    isRemoving: (lift: LiftData) => removing === occurrenceKey(lift),
    /** A lift change is being written or loaded: Swap and Remove wait for it. */
    busy: removing !== null || refreshing,
    /** Why the last change to `lift` failed, if it did. */
    errorFor: (lift: LiftData) => (error?.key === occurrenceKey(lift) ? error.message : null),
    swapped(lift: LiftData) {
      clearLiftDrafts(lift);
      changed();
    },
    /** Removes `lift` from today; whether it was, so the logger can say so (#2669). */
    async remove(lift: LiftData): Promise<boolean> {
      const key = occurrenceKey(lift);
      const { program, macrocycleNum, macrocycleId, workoutNum } = workout;
      setRemoving(key);
      setError(null);
      try {
        // This occurrence only: a lift the day lists twice keeps the other (#1637).
        await upsertLiftOverride(
          program,
          macrocycleNum,
          workoutNum,
          { action: 'remove', lift: lift.lift, ...(lift.occurrence ? { occurrence: lift.occurrence } : {}) },
          macrocycleId,
        );
        clearLiftDrafts(lift);
        changed();
        return true;
      } catch (err) {
        logClientError('upsertLiftOverride', err, {
          action: 'remove',
          program,
          macrocycleNum,
          workoutNum,
          lift: lift.lift,
          occurrence: lift.occurrence,
        });
        if (followMovedMacrocycle(err)) return false;
        setError({ key, message: writeFailureMessage(err, `Failed to remove ${liftName(lift.lift)}. Try again.`) });
        return false;
      } finally {
        setRemoving(null);
      }
    },
  };
}
