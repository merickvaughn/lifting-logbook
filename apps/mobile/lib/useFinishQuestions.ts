import type { ApiClient } from '@lifting-logbook/api-client';
import { currentMaxLookup } from '@lifting-logbook/core';
import type { MissingTrainingMaxResponse } from '@lifting-logbook/types';
import {
  answerMaxReset,
  MaxWriteRefused,
  MISSING_MAX_READ_TIMEOUT_MS,
  missingMaxCandidates,
  type LiftData,
  type LoggedSet,
  type MaxResetAnswerResult,
  type MaxResetRow,
} from '@lifting-logbook/view-models/logger';
import { isRefusal } from '@lifting-logbook/view-models/writeFailure';
import { useCallback, useEffect, useRef, useState } from 'react';

export { MISSING_MAX_READ_TIMEOUT_MS };

/**
 * A missing-max read that failed or timed out, as one greppable `[workout] <operation> failed` line
 * in the device log, with a count only, as a program's name can be the lifter's own words. Finish
 * moves on without the question, so without this a broken read would look like no lift missing a max.
 */
function logFinishError(operation: string, error: unknown, context: Record<string, string | number>): void {
  const summary = error instanceof Error ? { name: error.name, message: error.message } : String(error);
  console.warn(`[workout] ${operation} failed`, context, summary);
}

/** How the end mark's write came back. */
export type EndOutcome = { ok: true } | { ok: false; error: unknown };

/** The question Finish workout has open, if any. */
export type FinishQuestion =
  | { kind: 'resets'; rows: MaxResetRow[] }
  | { kind: 'missing'; rows: MissingTrainingMaxResponse[] };

/** What one Finish needs, taken when it starts, so a read meanwhile doesn't change what it asks about. */
export interface FinishStart {
  workout: { program: string; macrocycleNum: number; macrocycleId?: string; workoutNum: number };
  /** The training-max resets to offer (`maxResetRows`). */
  resets: MaxResetRow[];
  /** The lifts and sets as they stand, which the missing-max question reads (`missingMaxCandidates`). */
  lifts: readonly LiftData[];
  loggedSets: ReadonlyMap<string, LoggedSet>;
  /** Once every question is answered or left, with how the end mark came back. */
  after: (outcome: EndOutcome) => void;
  /** A reset answered and saved, so a second Finish of the same workout can leave out what it read (#1608). */
  answered: (row: MaxResetRow) => void;
}

type Run = Omit<FinishStart, 'resets'> & { ending: Promise<EndOutcome> };

/**
 * Finish workout's questions on the Workout tab (#3543), in the order of the web's
 * `useFinishWorkout`: the end mark (#2851) is sent when Finish starts, then the training-max resets
 * are asked (#1580, #1594), then the training maxes a logged lift is missing (#1246), and once they
 * are answered or left, `after` gets the end mark's outcome. Finishing is never held up: no rows, or
 * a missing-max read that fails or is slow, moves straight on.
 */
export function useFinishQuestions(client: ApiClient) {
  const [question, setQuestion] = useState<FinishQuestion | null>(null);
  const run = useRef<Run | null>(null);
  // The missing-max read's wait, cleared once it's over or the screen goes.
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // A late answer after the screen is gone must not set state.
  const unmounted = useRef(false);
  useEffect(() => {
    unmounted.current = false;
    return () => {
      unmounted.current = true;
      clearTimeout(timer.current);
    };
  }, []);

  const leave = useCallback(() => {
    const current = run.current;
    if (!unmounted.current) setQuestion(null);
    if (!current) return;
    // The run lasts until its end mark is back, so another press meanwhile starts nothing.
    void current.ending.then((outcome) => {
      if (run.current === current) run.current = null;
      if (!unmounted.current) current.after(outcome);
    });
  }, []);

  const askMissing = useCallback(() => {
    const current = run.current;
    if (!current) return;
    const asked = missingMaxCandidates(current.lifts, current.loggedSets);
    if (asked.length === 0) {
      leave();
      return;
    }
    // A failed or slow read is no question: the workout still finishes. Each is logged once; a read
    // that fails after the wait is over isn't counted again. The request isn't cancelled, as the
    // client takes no abort signal (#3553): its late answer is dropped.
    const context = { lifts: asked.length };
    let waited = false;
    const read = client.fetchMissingTrainingMaxes(current.workout.program, asked).catch((error: unknown) => {
      if (!waited) logFinishError('fetchMissingTrainingMaxes', error, context);
      return null;
    });
    const late = new Promise<null>((resolve) => {
      timer.current = setTimeout(() => {
        waited = true;
        logFinishError('fetchMissingTrainingMaxes', new Error(`Timed out after ${MISSING_MAX_READ_TIMEOUT_MS} ms`), context);
        resolve(null);
      }, MISSING_MAX_READ_TIMEOUT_MS);
    });
    void Promise.race([read, late]).then((list) => {
      clearTimeout(timer.current);
      waited = true;
      if (unmounted.current || run.current !== current) return;
      const ask = list?.filter((m) => !m.dismissed) ?? [];
      if (ask.length > 0) setQuestion({ kind: 'missing', rows: ask });
      else leave();
    });
  }, [client, leave]);

  /** Starts Finish workout: sends the end mark, then asks the questions. */
  const start = useCallback(
    ({ resets, ...rest }: FinishStart) => {
      // A second press before the first re-renders the button disabled is the same Finish.
      if (run.current) return;
      const { program, macrocycleNum, workoutNum, macrocycleId } = rest.workout;
      const ending = client.endWorkout(program, macrocycleNum, workoutNum, macrocycleId).then(
        (): EndOutcome => ({ ok: true }),
        (error: unknown): EndOutcome => ({ ok: false, error }),
      );
      run.current = { ...rest, ending };
      if (resets.length > 0) setQuestion({ kind: 'resets', rows: resets });
      else askMissing();
    },
    [client, askMissing],
  );

  /**
   * One reset answer's writes (`answerMaxReset`): the sets held in the workout's program, then on Yes
   * the lift's training max, or a complex's own max (#1594), as the web's MaxResetDialog writes them.
   */
  const answer = useCallback(
    (row: MaxResetRow, accept: boolean): Promise<MaxResetAnswerResult> => {
      const current = run.current;
      // The sheet shows only while a Finish runs, so there is always one.
      if (!current) return Promise.reject(new Error('No Finish workout is under way'));
      const { program, macrocycleId } = current.workout;
      const { complexId, proposedMax } = row;
      // A refusal stored nothing, so the max needs no read-back.
      const refused = (err: unknown) => {
        throw isRefusal(err) ? new MaxWriteRefused() : err;
      };
      return answerMaxReset(row, accept, {
        hold: (recordId, holdsMax) => client.updateLiftRecord(program, recordId, { holdsMax }, macrocycleId),
        writeMax:
          complexId === undefined
            ? () => client.updateTrainingMaxes(program, { maxes: [{ lift: row.lift, weight: proposedMax, unit: 'lbs' }] }).catch(refused)
            : () =>
                client
                  .updateBarbellComplex(complexId, { trainingMax: proposedMax })
                  .catch(refused)
                  .then((result) => {
                    // A conflict is about a name, which a write of the max alone can't meet: the API refused it.
                    if (!result.ok) throw new MaxWriteRefused(result.conflictMessage);
                  }),
        readMax:
          complexId === undefined
            ? async () => currentMaxLookup(await client.fetchTrainingMaxes(program))(row.lift)?.weight
            : async () => (await client.fetchBarbellComplexes()).find((c) => c.id === complexId)?.trainingMax ?? undefined,
      }).then((result) => {
        if (result.saved) current.answered(row);
        return result;
      });
    },
    [client],
  );

  return {
    question,
    /** A Finish is under way, from its start until its questions are answered or left. */
    running: useCallback(() => run.current !== null, []),
    start,
    answer,
    /** Every reset is answered or left: on to the missing maxes. */
    resetsDone: useCallback(() => {
      setQuestion(null);
      askMissing();
    }, [askMissing]),
    /** The missing-max question is answered or left. */
    missingDone: leave,
  };
}
