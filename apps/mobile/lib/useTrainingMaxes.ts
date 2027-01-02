import type {
  MissingTrainingMaxResponse,
  TrainingMaxHistoryEntryResponse,
  TrainingMaxImportBatchSummary,
  TrainingMaxResponse,
  WeightUnit,
} from '@lifting-logbook/types';
import { DEFAULT_WEIGHT_UNIT } from '@lifting-logbook/types/values';
import { programDisplayName } from '@lifting-logbook/view-models';
import { toCustomLiftName, type CustomLiftName } from '@lifting-logbook/view-models/trainingMaxes';
import { isCustomProgramId } from '@lifting-logbook/view-models/userPrograms';
import { useCallback, useEffect, useRef, useState } from 'react';

import { useApiClient } from '../api';
import { programOf } from './program';
import { useLatestRequest } from './useLatestRequest';

export type TrainingMaxesData = {
  program: string;
  unit: WeightUnit;
  maxes: TrainingMaxResponse[];
  history: TrainingMaxHistoryEntryResponse[];
  /** `null`: the list couldn't be read, so no Undo is offered. */
  imports: TrainingMaxImportBatchSummary[] | null;
  /** `null`: the list couldn't be read, so the section is left out. */
  missing: MissingTrainingMaxResponse[] | null;
  customLifts: CustomLiftName[];
  /** The program's name, which labels each import (#3302). */
  programName: string;
};

export type TrainingMaxesState =
  | { status: 'loading' }
  | { status: 'error' }
  /** `stale`: the last re-read failed, so what's shown may be out of date until a read succeeds. */
  | { status: 'loaded'; data: TrainingMaxesData; stale: boolean };

/**
 * Everything Settings → Training Maxes shows, for the active program, as the web page reads it
 * (#3163). The maxes and history are the page; the imports, the custom lifts' names and the lifts
 * without a max only add to it, so a failed read of one leaves the rest usable.
 * `reload` reads it all again and keeps the screen while it does; `reloadMaxes` reads only the
 * maxes, which is all a max set up under "Lifts without a training max" changes. A re-read that
 * fails keeps the screen and marks it `stale`.
 */
export function useTrainingMaxes(): TrainingMaxesState & { reload: () => void; reloadMaxes: () => void } {
  const client = useApiClient();
  const requests = useLatestRequest();
  const [state, setState] = useState<TrainingMaxesState>({ status: 'loading' });
  // The full read in flight, if any. A maxes-only read started meanwhile would supersede it and drop
  // what it brings (after an undo, the restored maxes and the shorter import list), so it reads all
  // again instead (#1405).
  const fullRead = useRef<number | null>(null);

  const failed = useCallback(
    (id: number) => () => {
      if (fullRead.current === id) fullRead.current = null;
      if (requests.isLatest(id)) setState((s) => (s.status === 'loaded' ? { ...s, stale: true } : { status: 'error' }));
    },
    [requests],
  );

  const reload = useCallback(() => {
    const id = requests.begin();
    fullRead.current = id;
    setState((s) => (s.status === 'loaded' ? s : { status: 'loading' }));
    client.fetchUserSettings().then((settings) => {
      if (!requests.isLatest(id)) return;
      const program = programOf(settings);
      Promise.all([
        client.fetchTrainingMaxes(program),
        client.fetchTrainingMaxHistory(program),
        // fallback-covered-by: trainingMaxes.test.tsx "says Undo isn't available…": without the
        // list the page still edits maxes, it only can't offer Undo.
        client.fetchTrainingMaxImportBatches(program).catch(() => null),
        // fallback-covered-by: trainingMaxes.test.tsx "labels a custom lift by its id…": without
        // the names a custom lift's row shows its stored id, as the web page does.
        client
          .fetchCustomLifts({ includeArchived: true })
          .then((lifts) => lifts.map(toCustomLiftName))
          .catch(() => []),
        // fallback-covered-by: trainingMaxes.test.tsx "leaves out the lifts without a max…": the
        // section is an offer, so the rest of the page shows without it.
        client.fetchMissingTrainingMaxes(program).catch(() => null),
        // Only a custom program's name needs a read (#3302). fallback-covered-by:
        // trainingMaxes.test.tsx "says Custom program when the custom programs can't be read":
        // without it, imports say Custom program.
        isCustomProgramId(program)
          ? client.fetchCustomPrograms().catch((err: unknown) => {
              console.warn('[training-maxes] custom programs fetch failed, imports say Custom program', err);
              return null;
            })
          : Promise.resolve([]),
      ]).then(([maxes, history, imports, customLifts, missing, customPrograms]) => {
        if (fullRead.current === id) fullRead.current = null;
        if (!requests.isLatest(id)) return;
        setState({
          status: 'loaded',
          stale: false,
          data: {
            program,
            unit: settings.unit ?? DEFAULT_WEIGHT_UNIT,
            maxes,
            history: history.entries,
            imports,
            missing,
            customLifts,
            programName: programDisplayName(program, customPrograms),
          },
        });
      }, failed(id));
    }, failed(id));
  }, [client, requests, failed]);

  const reloadMaxes = useCallback(() => {
    if (state.status !== 'loaded') return;
    if (fullRead.current !== null) {
      reload();
      return;
    }
    const id = requests.begin();
    const { program } = state.data;
    client.fetchTrainingMaxes(program).then((maxes) => {
      if (!requests.isLatest(id)) return;
      // Leaves `stale` as it is: only a full read clears it, since only that restarts the table.
      setState((s) => (s.status === 'loaded' ? { ...s, data: { ...s.data, maxes } } : s));
    }, failed(id));
  }, [client, requests, failed, state, reload]);

  useEffect(() => {
    reload();
  }, [reload]);

  return { ...state, reload, reloadMaxes };
}
