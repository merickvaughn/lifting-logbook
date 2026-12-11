import { useEffect, useRef, useState } from 'react';
import type { NonCycleWorkoutResponse } from '@lifting-logbook/types';
import { NON_CYCLE_PROGRAM } from '@lifting-logbook/types/values';
import { NO_DAY_EDITS, withoutPairing, withPairing, type DayPairing, type WorkoutDayEdits } from '@lifting-logbook/view-models';
import { buildDayEditsKey, readDayEdits, writeDayEdits } from '@/lib/workoutDayEdits';

/**
 * The supersets and circuits made on a non-cycle workout's page (#1745), kept on the device where
 * the logger keeps a workout's pairings, until the sets' `setGroup` holds them. A workout not
 * started yet has no number to keep them under, so they're kept once its first set gives it one.
 */
export function useNonCyclePairings(workout: NonCycleWorkoutResponse | null, loaded: NonCycleWorkoutResponse | null) {
  const keyOf = (w: NonCycleWorkoutResponse | null) =>
    w && buildDayEditsKey(NON_CYCLE_PROGRAM, 1, w.workoutNum, w.macrocycleId);
  const key = keyOf(workout);
  const loadedKey = keyOf(loaded);
  const [edits, setEdits] = useState<WorkoutDayEdits>(NO_DAY_EDITS);
  // The edits as of the last change. Storage is written from these at once: a write left inside a
  // state updater runs only if React renders again, which a page left right away doesn't (#1926).
  const editsRef = useRef(edits);
  function keep(next: WorkoutDayEdits) {
    editsRef.current = next;
    setEdits(next);
  }
  // Read after mount, since the server render can't see this device's storage, and only for the
  // workout the page was opened on. A workout started here may reuse a deleted workout's number,
  // so the page's own pairings replace whatever is stored under it.
  useEffect(() => {
    if (!key) return;
    if (!editsRef.current.pairings && key === loadedKey) keep(readDayEdits(key));
    else writeDayEdits(key, editsRef.current);
  }, [key, loadedKey]);

  function change(update: (prev: WorkoutDayEdits) => WorkoutDayEdits) {
    const next = update(editsRef.current);
    if (key) writeDayEdits(key, next);
    keep(next);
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
