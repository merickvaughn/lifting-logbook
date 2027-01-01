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

  const reload = useCallback(() => {
    const id = requests.begin();
    setState({ status: 'loading' });
    readContext(client, localToday()).then(
      (context) => requests.isLatest(id) && setState({ status: 'loaded', context }),
      (err: unknown) => {
        console.warn('[calendar] program read failed', err);
        if (requests.isLatest(id)) setState({ status: 'error' });
      },
    );
  }, [client, requests]);

  useEffect(() => {
    reload();
    return requests.invalidate;
  }, [reload, requests]);

  return { ...state, reload };
}

async function readContext(client: ApiClient, today: string): Promise<CalendarContext> {
  const settings = await client.fetchUserSettings();
  const program = programOf(settings);
  // From the window's start, as the web reads them (#1631); a day back, in case the day moves on.
  const from = calendarWindow(toIsoDate(addDaysUTC(parseIsoDate(today), -1))).start;
  let bodyWeightsFailed = false;
  const [dashboard, programSpecs, bodyWeights, phaseStretches] = await Promise.all([
    client.fetchMacrocycleDashboard(program),
    client.fetchProgramSpec(program),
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
 * The focus blocks as of the lifter's day, read when the screen opens and again when it comes back
 * into view on another day, as the web's re-reads when its tab comes back. Only the latest read
 * may land, so a slow earlier one can't bring back a removed block.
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

  useFocusEffect(
    useCallback(() => {
      const day = localToday();
      if (day === shownDay.current) return;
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
