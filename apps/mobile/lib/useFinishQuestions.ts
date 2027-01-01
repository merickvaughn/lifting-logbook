import type { ApiClient } from '@lifting-logbook/api-client';
import { currentMaxLookup } from '@lifting-logbook/core';
import type { MissingTrainingMaxResponse } from '@lifting-logbook/types';
import {
  answerMaxReset,
  MaxWriteRefused,
  missingMaxCandidates,
  type LiftData,
  type LoggedSet,
  type MaxResetAnswerResult,
  type MaxResetRow,
} from '@lifting-logbook/view-models/logger';
import { isRefusal } from '@lifting-logbook/view-models/writeFailure';
import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * How long Finish workout waits for the missing-max read before moving on without it, as the web's
 * `MISSING_MAX_READ_TIMEOUT_MS` (#1246): the lifter is waiting on a disabled button.
 */
export const MISSING_MAX_READ_TIMEOUT_MS = 5_000;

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
  // A late answer after the screen is gone must not set state.
  const unmounted = useRef(false);
  useEffect(() => {
    unmounted.current = false;
    return () => {
      unmounted.current = true;
    };
  }, []);

  const leave = useCallback(() => {
    const current = run.current;
    run.current = null;
    if (!unmounted.current) setQuestion(null);
    if (current) void current.ending.then((outcome) => !unmounted.current && current.after(outcome));
  }, []);

  const askMissing = useCallback(() => {
    const current = run.current;
    if (!current) return;
    const asked = missingMaxCandidates(current.lifts, current.loggedSets);
    if (asked.length === 0) {
      leave();
      return;
    }
    // A failed or slow read is no question: the workout still finishes.
    const read = client.fetchMissingTrainingMaxes(current.workout.program, asked).catch(() => null);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), MISSING_MAX_READ_TIMEOUT_MS);
    });
    void Promise.race([read, late]).then((list) => {
      clearTimeout(timer);
      if (unmounted.current || run.current !== current) return;
      const ask = list?.filter((m) => !m.dismissed) ?? [];
      if (ask.length > 0) setQuestion({ kind: 'missing', rows: ask });
      else leave();
    });
  }, [client, leave]);

  /** Starts Finish workout: sends the end mark, then asks the questions. */
  const start = useCallback(
    ({ resets, ...rest }: FinishStart) => {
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
      if (!current) return Promise.resolve({ saved: true });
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
      });
    },
    [client],
  );

  return {
    question,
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
