import type {
  CustomProgramSummaryResponse,
  LiftRecordResponse,
  MacrocycleSummaryResponse,
  PhaseStretchResponse,
  TrainingMaxHistoryEntryResponse,
  WeightUnit,
} from '@lifting-logbook/types';
import { DEFAULT_WEIGHT_UNIT } from '@lifting-logbook/types/values';
import { enrichLiftRecords, type CustomLiftName, type EnrichedRecord } from '@lifting-logbook/view-models/history';
import { isCustomProgramId, userPrograms, type UserProgram } from '@lifting-logbook/view-models/userPrograms';
import { useCallback, useEffect, useState } from 'react';

import { useApiClient } from '../api';
import { useLatestRequest } from './useLatestRequest';

export type HistoryData = {
  unit: WeightUnit;
  activeProgram: string | null;
  /** The lifter's programs, active first, as the web's History offers them (#1300, #1454). */
  programs: UserProgram[];
  /** The program shown; none for an account with no program, whose history is its non-cycle sets. */
  program: string | undefined;
  records: EnrichedRecord[];
  tmEntries: TrainingMaxHistoryEntryResponse[];
  macrocycles: MacrocycleSummaryResponse[];
  customLifts: CustomLiftName[];
  phaseStretches: PhaseStretchResponse[];
  /** A read that only adds to the history failed, so something may be missing: the screen says so. */
  partial: boolean;
};

export type HistoryState =
  | { status: 'loading' }
  | { status: 'error' }
  | ({ status: 'loaded'; refreshing: boolean } & HistoryData);

/**
 * The History tab's data, read as the web's History page reads it (apps/web/app/(authed)/history/
 * page.tsx): the lifter's programs, then the chosen program's sets, training-max history and
 * macrocycles, the non-cycle sets, the custom lifts that name imported sets, and the phase
 * stretches that tag a row. `choose` shows another program; `refresh` reads again keeping what is
 * shown. The sets themselves, the maxes and the macrocycles must be read, or the tab shows an
 * error with Retry rather than an empty history that reads as "nothing logged".
 */
export function useHistory(): HistoryState & { choose: (program: string) => void; refresh: () => void } {
  const client = useApiClient();
  const requests = useLatestRequest();
  const [state, setState] = useState<HistoryState>({ status: 'loading' });
  const [requested, setRequested] = useState<string | undefined>(undefined);

  const load = useCallback(
    (keepShown: boolean) => {
      const id = requests.begin();
      setState((s) => (keepShown && s.status === 'loaded' ? { ...s, refreshing: true } : { status: 'loading' }));
      let partial = false;
      const optional = <T>(read: Promise<T>, none: T): Promise<T> =>
        read.catch(() => {
          partial = true;
          return none;
        });
      (async () => {
        const [settings, customPrograms, recorded] = await Promise.all([
          client.fetchUserSettings(),
          optional(client.fetchCustomPrograms(), null as CustomProgramSummaryResponse[] | null),
          optional(client.fetchRecordedPrograms({ macrocycles: true }), [] as string[]),
        ]);
        const activeProgram = settings.activeProgram ?? null;
        // Unread custom programs would make every recorded custom id look deleted (#1465).
        const listable = customPrograms === null ? recorded.filter((p) => !isCustomProgramId(p)) : recorded;
        const programs = userPrograms(customPrograms ?? [], activeProgram, listable);
        const program = programs.find((p) => p.id === requested)?.id ?? activeProgram ?? programs[0]?.id;
        const fromProgram = <T>(read: (p: string) => Promise<T>, none: T): Promise<T> =>
          program === undefined ? Promise.resolve(none) : read(program);
        const [programRecords, nonCycle, tmHistory, macrocycles, customLifts, phaseStretches] = await Promise.all([
          fromProgram((p) => client.fetchLiftRecords(p), [] as LiftRecordResponse[]),
          client.fetchNonCycleRecords(),
          fromProgram((p) => client.fetchTrainingMaxHistory(p), { entries: [] as TrainingMaxHistoryEntryResponse[] }),
          fromProgram((p) => client.fetchMacrocycles(p), [] as MacrocycleSummaryResponse[]),
          // Import stores a custom lift's sets under its id (#1290); deleted ones too (#1293).
          optional(client.fetchCustomLifts({ includeArchived: true }), []),
          optional(client.fetchPhaseStretches(), [] as PhaseStretchResponse[]),
        ]);
        const liftNames = customLifts.map(({ id, name }) => ({ id, name }));
        return {
          unit: settings.unit ?? DEFAULT_WEIGHT_UNIT,
          activeProgram,
          programs,
          program,
          records: enrichLiftRecords([...programRecords, ...nonCycle], tmHistory.entries, liftNames),
          tmEntries: tmHistory.entries,
          macrocycles,
          customLifts: liftNames,
          phaseStretches,
          partial,
        };
      })().then(
        (data) => requests.isLatest(id) && setState({ status: 'loaded', refreshing: false, ...data }),
        () =>
          requests.isLatest(id) &&
          // A failed refresh keeps the history shown; a failed first read shows the error.
          setState((s) => (keepShown && s.status === 'loaded' ? { ...s, refreshing: false, partial: true } : { status: 'error' })),
      );
    },
    [client, requests, requested],
  );

  useEffect(() => {
    load(false);
  }, [load]);

  return {
    ...state,
    choose: setRequested,
    refresh: useCallback(() => load(true), [load]),
  };
}
