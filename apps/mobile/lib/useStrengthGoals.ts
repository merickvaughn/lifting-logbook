import type { BodyWeightResponse, StrengthGoalResponse, TrainingMaxResponse, WeightUnit } from '@lifting-logbook/types';
import { DEFAULT_WEIGHT_UNIT } from '@lifting-logbook/types/values';
import { toCustomLiftName, type CustomLiftName } from '@lifting-logbook/view-models/trainingMaxes';
import { useCallback, useEffect, useState } from 'react';

import { useApiClient } from '../api';
import { DEFAULT_PROGRAM } from '../workout';
import { useLatestRequest } from './useLatestRequest';

export type StrengthGoalsData = {
  program: string;
  unit: WeightUnit;
  maxes: TrainingMaxResponse[];
  goals: StrengthGoalResponse[];
  /** The latest weigh-in, or `null` when the lifter has none. */
  bodyWeight: BodyWeightResponse | null;
  customLifts: CustomLiftName[];
};

export type StrengthGoalsState = { status: 'loading' } | { status: 'error' } | { status: 'loaded'; data: StrengthGoalsData };

/**
 * Everything Settings → Strength Goals shows, for the active program, as the web page reads it
 * (#3165): the maxes, the goals, the latest body weight and the custom lifts' names. The names only
 * label a custom lift's card, so a failed read of them leaves the rest usable. Once loaded, the
 * screen keeps its own copy as goals and weights are saved, as the web form does; `reload` is the
 * load error's Retry and the read when the screen is shown again.
 */
export function useStrengthGoals(): StrengthGoalsState & { reload: () => void } {
  const client = useApiClient();
  const requests = useLatestRequest();
  const [state, setState] = useState<StrengthGoalsState>({ status: 'loading' });

  const reload = useCallback(() => {
    const id = requests.begin();
    const failed = () => requests.isLatest(id) && setState({ status: 'error' });
    setState({ status: 'loading' });
    client.fetchUserSettings().then((settings) => {
      if (!requests.isLatest(id)) return;
      const program = settings.activeProgram ?? DEFAULT_PROGRAM;
      Promise.all([
        client.fetchTrainingMaxes(program),
        client.fetchStrengthGoals(program),
        // A 404 (no weigh-in yet) reads as null.
        client.fetchLatestBodyWeight(),
        // fallback-covered-by: strengthGoals.test.tsx "labels a custom lift by its id…": without
        // the names a custom lift's card shows its stored id, as the web page does.
        client
          .fetchCustomLifts({ includeArchived: true })
          .then((lifts) => lifts.map(toCustomLiftName))
          .catch(() => []),
      ]).then(([maxes, goals, bodyWeight, customLifts]) => {
        if (!requests.isLatest(id)) return;
        setState({
          status: 'loaded',
          data: { program, unit: settings.unit ?? DEFAULT_WEIGHT_UNIT, maxes, goals, bodyWeight, customLifts },
        });
      }, failed);
    }, failed);
  }, [client, requests]);

  useEffect(() => {
    reload();
  }, [reload]);

  return { ...state, reload };
}
