import { useEffect, useState } from 'react';
import { NON_CYCLE_PROGRAM, type NonCycleWorkoutResponse } from '@lifting-logbook/types';
import { NO_DAY_EDITS, withoutPairing, withPairing, type DayPairing, type WorkoutDayEdits } from '@lifting-logbook/view-models';
import { buildDayEditsKey, readDayEdits, writeDayEdits } from '@/lib/workoutDayEdits';

/**
 * The supersets and circuits made on a non-cycle workout's page (#1745), kept on the device where
 * the logger keeps a workout's pairings, until the sets' `setGroup` holds them. A workout not
 * started yet has no number to keep them under, so they're kept once its first set gives it one.
 */
export function useNonCyclePairings(workout: NonCycleWorkoutResponse | null) {
  const key = workout && buildDayEditsKey(NON_CYCLE_PROGRAM, 1, workout.workoutNum, workout.macrocycleId);
  const [edits, setEdits] = useState<WorkoutDayEdits>(NO_DAY_EDITS);
  // Read after mount, since the server render can't see this device's storage. Pairings made
  // before the workout had a number are saved under it instead.
  useEffect(() => {
    if (!key) return;
    setEdits((current) => {
      if (!current.pairings) return readDayEdits(key);
      writeDayEdits(key, current);
      return current;
    });
  }, [key]);

  function change(update: (prev: WorkoutDayEdits) => WorkoutDayEdits) {
    setEdits((prev) => {
      const next = update(prev);
      if (key) writeDayEdits(key, next);
      return next;
    });
  }

  return {
    pairings: edits.pairings ?? [],
    pair: (pairing: DayPairing) => change((prev) => withPairing(prev, pairing)),
    unpair: (tag: string) => change((prev) => withoutPairing(prev, tag)),
    /**
     * The workout is gone: what was kept under its number goes, as the next workout may take it. The
     * page keeps its pairings, which an emptied workout's next set saves again.
     */
    forget: () => {
      if (key) writeDayEdits(key, NO_DAY_EDITS);
    },
  };
}
