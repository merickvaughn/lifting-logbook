import { writeFailureMessage } from '@lifting-logbook/view-models/writeFailure';
import { useState } from 'react';

import { macrocycleChanged } from '../../lib/macrocycleChanged';
import { WORKOUT_CHANGED_MESSAGE } from '../../lib/manageLifts';
import type { useSingleFlight } from '../../lib/useSingleFlight';

/** What the screen gives its forms' writes. */
export interface WorkoutWrites {
  /** The screen's one write at a time, shared by all its forms so no two writes overlap. */
  flight: ReturnType<typeof useSingleFlight>;
  /** A write starts, so what the last one said no longer applies. */
  started: () => void;
  /** Reads the workout again, saying `said` on the screen: what a saved write did, or that nothing was saved. */
  changed: (said: string) => void;
}

/**
 * One write from the workout detail screen (#3438), as the web's forms make theirs: one at a time
 * across the screen, its error shown by the form, and a `[workout] <operation> failed` line in the
 * device log. What a saved write did is said on the screen rather than in the form, which the read
 * after it can take away. A write the API refused because the workout's macrocycle changed reads the
 * workout again and says nothing was saved, as Manage Lifts does (#1198), on the screen too, since
 * that read can open the workout in its new macrocycle.
 */
export function useWorkoutWrite(operation: string, writes: WorkoutWrites) {
  const [error, setError] = useState<string | undefined>(undefined);

  const run = (send: () => Promise<unknown>, fallback: string, done: () => string) => {
    void writes.flight.run(async () => {
      setError(undefined);
      writes.started();
      try {
        await send();
      } catch (err: unknown) {
        console.warn(`[workout] ${operation} failed`, err);
        if (macrocycleChanged(err)) {
          writes.changed(WORKOUT_CHANGED_MESSAGE);
          return;
        }
        setError(writeFailureMessage(err, fallback));
        return;
      }
      writes.changed(done());
    });
  };

  return { busy: writes.flight.busy, error, setError, run };
}
