import type {
  MissingTrainingMaxResponse,
  TrainingMaxHistoryEntryResponse,
  TrainingMaxImportBatchSummary,
  TrainingMaxResponse,
  WeightUnit,
} from '@lifting-logbook/types';
import { DEFAULT_WEIGHT_INCREMENT, DEFAULT_WEIGHT_UNIT } from '@lifting-logbook/types/values';
import { resolveStepIncrements, toCustomLiftName, type CustomLiftName } from '@lifting-logbook/view-models/trainingMaxes';
import { useCallback, useEffect, useState } from 'react';

import { useApiClient } from '../api';
import { DEFAULT_PROGRAM } from '../workout';
import { useLatestRequest } from './useLatestRequest';

export type TrainingMaxesData = {
  program: string;
  unit: WeightUnit;
  /** The lifter's weight increment, the step for a lift with no program increment. */
  defaultIncrement: number;
  maxes: TrainingMaxResponse[];
  /** Per-lift step, keyed by the stored lift. */
  increments: Record<string, number>;
  history: TrainingMaxHistoryEntryResponse[];
  /** `null`: the list couldn't be read, so no Undo is offered. */
  imports: TrainingMaxImportBatchSummary[] | null;
  /** `null`: the list couldn't be read, so the section is left out. */
  missing: MissingTrainingMaxResponse[] | null;
  customLifts: CustomLiftName[];
};

export type TrainingMaxesState =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'loaded'; data: TrainingMaxesData; /** Goes up with every read, for a part that starts over. */ reads: number };

/**
 * Everything Settings → Training Maxes shows, for the active program, as the web page reads it
 * (#3163). The maxes, history and program spec are the page; the imports, the custom lifts' names
 * and the lifts without a max only add to it, so a failed read of one leaves the rest usable.
 * `reload` reads it all again and keeps the screen while it does.
 */
export function useTrainingMaxes(): TrainingMaxesState & { reload: () => void } {
  const client = useApiClient();
  const requests = useLatestRequest();
  const [state, setState] = useState<TrainingMaxesState>({ status: 'loading' });

  const reload = useCallback(() => {
    const id = requests.begin();
    setState((s) => (s.status === 'loaded' ? s : { status: 'loading' }));
    const failed = () => requests.isLatest(id) && setState((s) => (s.status === 'loaded' ? s : { status: 'error' }));
    client.fetchUserSettings().then((settings) => {
      if (!requests.isLatest(id)) return;
      const program = settings.activeProgram ?? DEFAULT_PROGRAM;
      const defaultIncrement = settings.defaultWeightIncrement ?? DEFAULT_WEIGHT_INCREMENT;
      Promise.all([
        client.fetchTrainingMaxes(program),
        client.fetchTrainingMaxHistory(program),
        client.fetchProgramSpec(program),
        client.fetchTrainingMaxImportBatches(program).catch(() => null),
        client
          .fetchCustomLifts({ includeArchived: true })
          .then((lifts) => lifts.map(toCustomLiftName))
          .catch(() => []),
        client.fetchMissingTrainingMaxes(program).catch(() => null),
      ]).then(([maxes, history, specs, imports, customLifts, missing]) => {
        if (!requests.isLatest(id)) return;
        const increments = resolveStepIncrements(
          maxes.map((m) => m.lift),
          specs,
          defaultIncrement,
        );
        setState((s) => ({
          status: 'loaded',
          reads: s.status === 'loaded' ? s.reads + 1 : 1,
          data: {
            program,
            unit: settings.unit ?? DEFAULT_WEIGHT_UNIT,
            defaultIncrement,
            maxes,
            increments,
            history: history.entries,
            imports,
            missing,
            customLifts,
          },
        }));
      }, failed);
    }, failed);
  }, [client, requests]);

  useEffect(() => {
    reload();
  }, [reload]);

  return { ...state, reload };
}
