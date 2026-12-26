import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import type { MissingTrainingMaxResponse } from '@lifting-logbook/types';
import {
  missingMaxCandidates,
  type LiftData,
  type LoggedSet,
  type MaxResetRow,
} from '@lifting-logbook/view-models';
import { fetchMissingTrainingMaxes } from '@/lib/client-api';
import { finishedHref } from '@/lib/finishedFlag';
import { logClientError } from '@/lib/log-client-error';
import { withTimeout } from '@/lib/with-timeout';

/**
 * How long Finish workout waits for the missing-max read before leaving without it (#1246).
 * Shorter than the client's own timeout: the lifter is waiting on a disabled button.
 */
export const MISSING_MAX_READ_TIMEOUT_MS = 5_000;

/**
 * Finish workout's questions, then leaving the workout: the training-max resets first (#1580), then
 * the training maxes a logged lift is missing (#1246).
 */
export function useFinishWorkout({
  program,
  macrocycleNum,
  workoutNum,
  lifts,
  loggedSets,
}: {
  program: string;
  macrocycleNum: number;
  workoutNum: number;
  lifts: readonly LiftData[];
  loggedSets: ReadonlyMap<string, LoggedSet>;
}) {
  const router = useRouter();
  // The missing-max read is in flight, then its answer (#1246).
  const [finishing, setFinishing] = useState(false);
  const [missingMaxes, setMissingMaxes] = useState<MissingTrainingMaxResponse[] | null>(null);
  // The training-max reset offer, before the missing-max one (#1580).
  const [maxResets, setMaxResets] = useState<MaxResetRow[] | null>(null);
  // The resets were asked after a logged workout moved in (#2790), not by Finish workout: answering
  // them stays on the workout, and the dialog says why it asks.
  const [askedForMove, setAskedForMove] = useState(false);
  // A late answer to that read, after the lifter has gone elsewhere, must not navigate them.
  const unmounted = useRef(false);
  useEffect(() => {
    unmounted.current = false;
    return () => {
      unmounted.current = true;
    };
  }, []);

  // The flag has the dashboard say the workout finished (#2198).
  function leave() {
    router.push(finishedHref(`/macrocycle/${macrocycleNum}`, workoutNum));
  }

  // Offers to set up a training max for a lift this workout logged that plans from one and has none
  // (#1246). Finishing is never held up: no such lift, or a failed or slow read, navigates at once.
  function askForMissingMaxes() {
    const asked = missingMaxCandidates(lifts, loggedSets);
    if (asked.length === 0) {
      leave();
      return;
    }
    setFinishing(true);
    const context = { program, source: 'workout' };
    // Once the read has timed out, its late failure is the same one already logged.
    let timedOut = false;
    // fallback-covered-by: apps/web/app/(authed)/macrocycle/[macrocycleNum]/workout/[workoutNum]/WorkoutLogger.test.tsx
    const read = fetchMissingTrainingMaxes(program, asked).catch((err: unknown) => {
      if (!timedOut) logClientError('fetchMissingTrainingMaxes', err, context);
      return null;
    });
    void withTimeout(read, MISSING_MAX_READ_TIMEOUT_MS, null, () => {
      timedOut = true;
      logClientError('fetchMissingTrainingMaxes', new Error(`Timed out after ${MISSING_MAX_READ_TIMEOUT_MS} ms`), context);
    }).then((list) => {
      if (unmounted.current) return;
      const ask = list?.filter((m) => !m.dismissed) ?? [];
      if (ask.length > 0) setMissingMaxes(ask);
      else leave();
    });
  }

  return {
    finishing,
    maxResets,
    /** The resets shown were asked after a logged workout moved in, not by Finish workout. */
    askedForMove,
    missingMaxes,
    leave,
    /**
     * Starts Finish workout's questions with `resets`, the training-max resets to offer. Given a
     * promise of them, the Finish button says it's finishing until they're known (#2898).
     */
    start(resets: MaxResetRow[] | Promise<MaxResetRow[]>) {
      setAskedForMove(false);
      const ask = (rows: MaxResetRow[]) => {
        if (unmounted.current) return;
        if (rows.length > 0) setMaxResets(rows);
        else askForMissingMaxes();
      };
      if (Array.isArray(resets)) return ask(resets);
      setFinishing(true);
      void resets.then(ask);
    },
    /**
     * Asks Finish workout's training-max resets alone, after a logged workout moved in (#2790, the
     * owner's decision 2): the same rows and dialog, but the lifter stays on the workout after.
     */
    askResets(resets: MaxResetRow[]) {
      if (resets.length === 0) return;
      setAskedForMove(true);
      setMaxResets(resets);
    },
    /** Every reset is answered or skipped. Returns true when the lifter stays on the workout. */
    resetsDone(): boolean {
      setMaxResets(null);
      if (askedForMove) {
        setAskedForMove(false);
        return true;
      }
      askForMissingMaxes();
      return false;
    },
  };
}
