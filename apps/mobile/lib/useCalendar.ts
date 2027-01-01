import type { ApiClient } from '@lifting-logbook/api-client';
import { addDaysUTC, localToday, parseIsoDate, toIsoDate, withMacrocycleLength } from '@lifting-logbook/core';
import type { BodyWeightResponse, FocusBlockResponse, PhaseStretchResponse, WeightUnit } from '@lifting-logbook/types';
import { DEFAULT_WEIGHT_UNIT } from '@lifting-logbook/types/values';
import { buildPhaseTemplate, buildWorkoutDays, resolveProgramPlanMeta, workoutDateResolver } from '@lifting-logbook/view-models';
import { calendarWindow, datedProgramPhases, type DatedPhase } from '@lifting-logbook/view-models/calendar';
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';

import { useApiClient } from '../api';
import { programOf } from './program';
import { useLatestRequest } from './useLatestRequest';

/** What the calendar draws besides the focus blocks, read once when it opens (#3542). */
export interface CalendarContext {
  unit: WeightUnit;
  /** The current macrocycle's phases, dated from its workouts; empty with no macrocycle. */
  phases: DatedPhase[];
  /** The lifter's weigh-ins from the window's start on; empty when they couldn't be read. */
  bodyWeights: BodyWeightResponse[];
  bodyWeightsFailed: boolean;
  /** The diet and training phase stretches, or null when they couldn't be read. */
  phaseStretches: PhaseStretchResponse[] | null;
}

export type CalendarContextState = { status: 'loading' } | { status: 'error' } | { status: 'loaded'; context: CalendarContext };

/**
 * The reads the web's calendar page makes on its server: the lifter's settings, the active
 * program's current macrocycle and spec, their weigh-ins and their phase stretches. The program
 * reads are needed; a failed weigh-in or phase read says so on its row, as on the web.
 */
export function useCalendarContext(): CalendarContextState & { reload: () => void } {
  const client = useApiClient();
  const requests = useLatestRequest();
  const [state, setState] = useState<CalendarContextState>({ status: 'loading' });

  // A quiet read keeps what is shown while it runs, and keeps it if the read fails.
  const read = useCallback(
    (quiet: boolean) => {
      const id = requests.begin();
      if (!quiet) setState({ status: 'loading' });
      readContext(client, localToday()).then(
        (context) => requests.isLatest(id) && setState({ status: 'loaded', context }),
        (err: unknown) => {
          console.warn('[calendar] program read failed', { quiet }, err);
          if (requests.isLatest(id) && !quiet) setState({ status: 'error' });
        },
      );
    },
    [client, requests],
  );

  useEffect(() => {
    read(false);
    return requests.invalidate;
  }, [read, requests]);

  // Back from a screen the cards open (Settings → Phases, Programs), it shows what changed there:
  // quietly once the calendar is drawn. Before that, the return's read replaces the first one, so a
  // failure must show its error rather than leave the screen loading.
  const shown = useRef(false);
  shown.current = state.status === 'loaded';
  useOnReturn(useCallback(() => read(shown.current), [read]));

  return { ...state, reload: useCallback(() => read(false), [read]) };
}

/** Calls `onReturn` each time the screen comes back into view, but not when it first opens. */
function useOnReturn(onReturn: () => void) {
  const opened = useRef(false);
  useFocusEffect(
    useCallback(() => {
      if (opened.current) onReturn();
      opened.current = true;
    }, [onReturn]),
  );
}

async function readContext(client: ApiClient, today: string): Promise<CalendarContext> {
  const settings = await client.fetchUserSettings();
  const program = programOf(settings);
  // From the window's start, as the web reads them (#1631); a day back, in case the day moves on.
  const from = calendarWindow(toIsoDate(addDaysUTC(parseIsoDate(today), -1))).start;
  let bodyWeightsFailed = false;
  let specFailed = false;
  let specError: unknown;
  const [dashboard, programSpecs, bodyWeights, phaseStretches] = await Promise.all([
    client.fetchMacrocycleDashboard(program),
    // Only a macrocycle in progress needs the spec: with none, a deleted program's spec read fails
    // and the rest of the calendar still shows, as readMacrocycleInProgress treats it.
    // fallback-covered-by: apps/mobile/calendar.test.tsx
    client.fetchProgramSpec(program).catch((err: unknown) => {
      specFailed = true;
      specError = err;
      return [];
    }),
    // fallback-covered-by: apps/mobile/calendar.test.tsx
    client.fetchBodyWeights({ from }).catch((err: unknown): BodyWeightResponse[] => {
      console.warn('[calendar] body weight read failed, the calendar shows no line', err);
      bodyWeightsFailed = true;
      return [];
    }),
    // fallback-covered-by: apps/mobile/calendar.test.tsx
    client.fetchPhaseStretches().catch((err: unknown) => {
      console.warn('[calendar] phase stretches read failed, the calendar shows no phases', err);
      return null;
    }),
  ]);
  let phases: DatedPhase[] = [];
  if (dashboard) {
    if (specFailed) throw specError;
    // As the current macrocycle runs it, with any length chosen for it (#2675).
    const specs = withMacrocycleLength(programSpecs, dashboard.lengthWeeks);
    const template = buildPhaseTemplate(resolveProgramPlanMeta(program, specs));
    const days = buildWorkoutDays(specs, dashboard.macrocycleStartDate, program);
    phases = datedProgramPhases(template, days, workoutDateResolver(dashboard));
  }
  return { unit: settings.unit ?? DEFAULT_WEIGHT_UNIT, phases, bodyWeights, bodyWeightsFailed, phaseStretches };
}

export interface CalendarBlocks {
  today: string;
  /** Null until the first read answers. */
  blocks: FocusBlockResponse[] | null;
  loadFailed: boolean;
  /** Reads them again for today. */
  reload: () => Promise<void>;
  /** Shows a change at once, before the re-read that follows it. */
  apply: (change: (blocks: FocusBlockResponse[]) => FocusBlockResponse[]) => void;
}

/**
 * The focus blocks as of the lifter's day, read when the screen opens and again each time it comes
 * back into view (from Focus work, or on another day), as the web's re-reads when its tab comes
 * back. Only the latest read may land, so a slow earlier one can't bring back a removed block.
 */
export function useCalendarBlocks(): CalendarBlocks {
  const client = useApiClient();
  const requests = useLatestRequest();
  const [today, setToday] = useState(localToday);
  const [blocks, setBlocks] = useState<FocusBlockResponse[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const shownDay = useRef(today);

  const load = useCallback(
    async (day: string) => {
      const id = requests.begin();
      try {
        const fresh = await client.fetchFocusBlocks(day);
        if (!requests.isLatest(id)) return;
        setBlocks(fresh);
        setLoadFailed(false);
      } catch (err) {
        console.warn('[calendar] focus blocks read failed', { today: day }, err);
        if (requests.isLatest(id)) setLoadFailed(true);
      }
    },
    [client, requests],
  );

  useEffect(() => {
    void load(shownDay.current);
    return requests.invalidate;
  }, [load, requests]);

  useOnReturn(
    useCallback(() => {
      const day = localToday();
      shownDay.current = day;
      setToday(day);
      void load(day);
    }, [load]),
  );

  return {
    today,
    blocks,
    loadFailed,
    reload: useCallback(() => load(shownDay.current), [load]),
    apply: useCallback((change) => setBlocks((current) => current && change(current)), []),
  };
}
