import type {
  CustomProgramSummaryResponse,
  ImportBatchSummary,
  LengthUnit,
  LiftRecordResponse,
  MacrocycleSummaryResponse,
  PhaseStretchResponse,
  TrainingMaxHistoryEntryResponse,
  WeightUnit,
} from '@lifting-logbook/types';
import { DEFAULT_WEIGHT_UNIT } from '@lifting-logbook/types/values';
import { enrichLiftRecords, type CustomLiftName, type EnrichedRecord } from '@lifting-logbook/view-models/history';
import { userPrograms, type UserProgram } from '@lifting-logbook/view-models/userPrograms';
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';

import { useApiClient } from '../api';
import { useLatestRequest } from './useLatestRequest';

export type HistoryData = {
  unit: WeightUnit;
  /** The unit body measurements show in (#3353). */
  lengthUnit: LengthUnit;
  activeProgram: string | null;
  /** The lifter's programs, active first, as the web's History offers them (#1300, #1454). */
  programs: UserProgram[];
  /** The program shown; none for an account with no program, whose history is its non-cycle sets. */
  program: string | undefined;
  records: EnrichedRecord[];
  tmEntries: TrainingMaxHistoryEntryResponse[];
  macrocycles: MacrocycleSummaryResponse[];
  /**
   * The imports that touched the program, newest first, each undoable (#1257, #3267); `null` when
   * the list couldn't be read, so Macrocycles offers no Undo and says why.
   */
  imports: ImportBatchSummary[] | null;
  customLifts: CustomLiftName[];
  phaseStretches: PhaseStretchResponse[];
  /** A read that only adds to the history failed, so something may be missing: the screen says so. */
  partial: boolean;
};

/**
 * A later read that failed while history was shown, which kept it: a refresh (pull down, or
 * coming back to the tab) or a switch to another program. The screen says which, since what is
 * shown is then older, or another program's, rather than partly missing.
 */
export type HistoryReadFailure = 'refresh' | 'switch';

export type HistoryState =
  | { status: 'loading' }
  | { status: 'error' }
  | ({ status: 'loaded'; refreshing: boolean; failed: HistoryReadFailure | null } & HistoryData);

/**
 * The History tab's data, read as the web's History page reads it (apps/web/app/(authed)/history/
 * page.tsx): the lifter's programs, then the chosen program's sets, training-max history and
 * macrocycles, the non-cycle sets, the custom lifts that name imported sets, and the phase
 * stretches that tag a row. `choose` shows another program; `refresh` reads again. Once history is
 * shown, every later read (a refresh, a program switch, coming back to the tab) keeps it on screen
 * until the new one arrives, and keeps it if that read fails. The sets themselves, the maxes and the
 * macrocycles must be read, or the first load shows an error with Retry rather than an empty
 * history that reads as "nothing logged".
 */
export function useHistory(): HistoryState & { choose: (program: string) => void; refresh: () => void } {
  const client = useApiClient();
  const requests = useLatestRequest();
  const [state, setState] = useState<HistoryState>({ status: 'loading' });
  const [requested, setRequested] = useState<string | undefined>(undefined);

  const load = useCallback(
    () => {
      const id = requests.begin();
      setState((s) => (s.status === 'loaded' ? { ...s, refreshing: true } : { status: 'loading' }));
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
        // Unread custom programs pass as null, so their recorded ids aren't listed as deleted (#1465).
        const programs = userPrograms(customPrograms, activeProgram, recorded);
        const program = programs.find((p) => p.id === requested)?.id ?? activeProgram ?? programs[0]?.id;
        const fromProgram = <T>(read: (p: string) => Promise<T>, none: T): Promise<T> =>
          program === undefined ? Promise.resolve(none) : read(program);
        const [programRecords, nonCycle, tmHistory, macrocycles, imports, customLifts, phaseStretches] = await Promise.all([
          fromProgram((p) => client.fetchLiftRecords(p), [] as LiftRecordResponse[]),
          client.fetchNonCycleRecords(),
          fromProgram((p) => client.fetchTrainingMaxHistory(p), { entries: [] as TrainingMaxHistoryEntryResponse[] }),
          fromProgram((p) => client.fetchMacrocycles(p), [] as MacrocycleSummaryResponse[]),
          // Without these the history is whole but offers no Undo, which Macrocycles says itself.
          fromProgram((p) => client.fetchImportBatches(p), [] as ImportBatchSummary[]).catch(() => null),
          // Import stores a custom lift's sets under its id (#1290); deleted ones too (#1293).
          optional(client.fetchCustomLifts({ includeArchived: true }), []),
          optional(client.fetchPhaseStretches(), [] as PhaseStretchResponse[]),
        ]);
        const liftNames = customLifts.map(({ id, name }) => ({ id, name }));
        return {
          unit: settings.unit ?? DEFAULT_WEIGHT_UNIT,
          lengthUnit: settings.lengthUnit,
          activeProgram,
          programs,
          program,
          records: enrichLiftRecords([...programRecords, ...nonCycle], tmHistory.entries, liftNames),
          tmEntries: tmHistory.entries,
          macrocycles,
          imports,
          customLifts: liftNames,
          phaseStretches,
          partial,
        };
      })().then(
        (data) => requests.isLatest(id) && setState({ status: 'loaded', refreshing: false, failed: null, ...data }),
        () =>
          requests.isLatest(id) &&
          // A failed later read keeps the history shown; a failed first read shows the error.
          setState((s) =>
            s.status === 'loaded'
              ? { ...s, refreshing: false, failed: requested !== undefined && requested !== s.program ? 'switch' : 'refresh' }
              : { status: 'error' },
          ),
      );
    },
    [client, requests, requested],
  );

  // The first read, and again for each program chosen.
  useEffect(() => {
    load();
  }, [load]);

  // Coming back to the tab reads again, so sets just logged on the Workout tab show. The first
  // focus is the mount, which the effect above already reads for. Through a ref, so choosing a
  // program (a new `load`) doesn't re-run this and read twice.
  const focused = useRef(false);
  const latestLoad = useRef(load);
  useEffect(() => {
    latestLoad.current = load;
  }, [load]);
  useFocusEffect(
    useCallback(() => {
      if (focused.current) latestLoad.current();
      focused.current = true;
    }, []),
  );

  return {
    ...state,
    choose: setRequested,
    refresh: load,
  };
}
