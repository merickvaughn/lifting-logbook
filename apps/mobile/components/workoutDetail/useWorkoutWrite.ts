import { writeFailureMessage } from '@lifting-logbook/view-models/writeFailure';
import { useCallback, useRef, useState } from 'react';

import { macrocycleChanged } from '../../lib/macrocycleChanged';
import { WORKOUT_CHANGED_MESSAGE } from '../../lib/manageLifts';

/**
 * One write from the workout detail screen (#3438), as the web's forms make theirs: one at a time,
 * its error shown by the form, and a `[workout] <operation> failed` line in the device log. A write
 * the API refused because the workout's macrocycle changed reads the workout again and says nothing
 * was saved, as Manage Lifts does (#1198). `onChanged` reads the workout again and says what a saved
 * write did, on the screen rather than in the form, which the read can take away.
 */
export function useWorkoutWrite(operation: string, onChanged: (said?: string) => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>(undefined);
  const running = useRef(false);

  const run = useCallback(
    (send: () => Promise<unknown>, fallback: string, done: () => string) => {
      if (running.current) return;
      running.current = true;
      setBusy(true);
      setError(undefined);
      send().then(
        () => {
          running.current = false;
          setBusy(false);
          onChanged(done());
        },
        (err: unknown) => {
          running.current = false;
          setBusy(false);
          console.warn(`[workout] ${operation} failed`, err);
          if (macrocycleChanged(err)) {
            setError(WORKOUT_CHANGED_MESSAGE);
            onChanged();
            return;
          }
          setError(writeFailureMessage(err, fallback));
        },
      );
    },
    [onChanged, operation],
  );

  return { busy, error, setError, run };
}
