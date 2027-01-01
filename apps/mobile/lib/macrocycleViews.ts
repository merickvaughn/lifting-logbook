import type { ApiClient } from '@lifting-logbook/api-client';
import { complexIdOf, expandComplexSlots, localToday, withMacrocycleLength } from '@lifting-logbook/core';
import type { MacrocycleDashboardResponse } from '@lifting-logbook/types';
import {
  buildWorkoutDays,
  deriveProgramPhases,
  deriveProgramSummary,
  equipmentMarker,
  estimateCompletionDate,
  liftDisplayName,
  programDisplayName,
  programEditorTarget,
  resolveProgramPlanMeta,
  type LiftEquipmentMark,
  type ProgramEditorTarget,
  type ProgramPhase,
  type ProgramSummary,
} from '@lifting-logbook/view-models';
import { isCustomProgramId } from '@lifting-logbook/view-models/userPrograms';
import { volumeResolverInputs, type VolumeResolverInputs } from '@lifting-logbook/view-models/volume';
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';

import { useApiClient } from '../api';
import { readMacrocycleInProgress } from './program';
import { useLatestRequest } from './useLatestRequest';
import { inTime } from './useVolumeInputs';

/**
 * A view's read: loading, failed (with Retry), or loaded, where `null` means there's nothing to show:
 * no macrocycle in progress for the Plan and Program, an unknown lift for a lift's detail.
 */
export type ViewLoad<T> = { status: 'loading' } | { status: 'error' } | { status: 'loaded'; view: T | null };

/**
 * Reads a view when its screen opens, again each time it comes back into focus (from the program
 * editor or the equipment settings, which change what it shows) and when the app comes back from
 * the web, where a swap may have been chosen. Those re-reads keep what's on screen until they
 * answer, and a failed one leaves it there. `retry` reads again from the loading state. Only the
 * newest read may set state. A failed read warns `[<tag>] <what> read failed`. `onAppReturn: false`
 * skips the read on coming back to the app, for a screen nothing on the web changes while it's open.
 */
export function useMacrocycleView<T>(
  what: string,
  load: (client: ApiClient) => Promise<T | null>,
  { tag = 'macrocycle', onAppReturn = true }: { tag?: string; onAppReturn?: boolean } = {},
): { load: ViewLoad<T>; retry: () => void } {
  const client = useApiClient();
  const requests = useLatestRequest();
  const [state, setState] = useState<ViewLoad<T>>({ status: 'loading' });
  const loadRef = useRef(load);
  loadRef.current = load;
  const read = useCallback(
    (quiet: boolean) => {
      const id = requests.begin();
      if (!quiet) setState({ status: 'loading' });
      loadRef.current(client).then(
        (view) => requests.isLatest(id) && setState({ status: 'loaded', view }),
        (err: unknown) => {
          if (!requests.isLatest(id)) return;
          console.warn(`[${tag}] ${what} read failed`, err);
          setState((shown) => (shown.status === 'loaded' ? shown : { status: 'error' }));
        },
      );
    },
    [client, requests, tag, what],
  );
  useFocusEffect(
    useCallback(() => {
      read(true);
      return requests.invalidate;
    }, [read, requests]),
  );
  useEffect(() => {
    if (!onAppReturn) return undefined;
    const subscription = AppState.addEventListener('change', (next) => {
      if (next === 'active') read(true);
    });
    return () => subscription.remove();
  }, [onAppReturn, read]);
  // A new `load` on the same screen (a route reused with another lift) reads afresh, rather than
  // keeping the last one's view. The focus effect covers the first read.
  const shownLoad = useRef(load);
  useEffect(() => {
    if (shownLoad.current === load) return;
    shownLoad.current = load;
    read(false);
  }, [load, read]);
  const retry = useCallback(() => read(false), [read]);
  return { load: state, retry };
}

/**
 * A read that fails soft: its answer, or `fallback` when it fails or takes longer than the weekly
 * counts wait, with a `[macrocycle]` warning saying what the view shows instead.
 */
export async function soft<T, F>(read: Promise<T>, fallback: F, instead: string, tag = 'macrocycle'): Promise<T | F> {
  const answer = await inTime(read);
  if (answer !== null) return answer;
  console.warn(`[${tag}] a read failed or ran slow: ${instead}`);
  return fallback;
}

/** The web's Macrocycle Plan page on the phone (#3422). */
export interface PlanView {
  macrocycleNum: number;
  startDate: string;
  estCompletion: string;
  durationWeeks: number;
  /** Whether the phases are mesocycles or single weeks, which names the section and its glossary entry. */
  phaseStyle: 'mesocycle' | 'week';
  phases: ProgramPhase[];
}

export async function loadPlan(client: ApiClient): Promise<PlanView | null> {
  const current = await readMacrocycleInProgress(client);
  if (!current) return null;
  const { program, dashboard } = current;
  // As this macrocycle runs it, with any length chosen for it (#2675).
  const specs = withMacrocycleLength(current.specs, dashboard.lengthWeeks);
  const meta = resolveProgramPlanMeta(program, specs);
  const days = buildWorkoutDays(specs, dashboard.macrocycleStartDate, program);
  return {
    macrocycleNum: dashboard.macrocycleNum,
    startDate: dashboard.macrocycleStartDate,
    estCompletion: estimateCompletionDate(days, dashboard),
    durationWeeks: meta.lengthWeeks,
    phaseStyle: meta.phaseStyle === 'mesocycle' ? 'mesocycle' : 'week',
    phases: deriveProgramPhases(days, dashboard, localToday(), meta),
  };
}

/** What marks a lift the lifter's equipment can't do, or why nothing is marked. */
export type EquipmentMarks =
  | { kind: 'marks'; mark: (lift: string) => LiftEquipmentMark | undefined }
  /** No list saved: the view asks for one, as the web does (#2534). */
  | { kind: 'no-saved-list' }
  /** A read failed or ran slow: nothing is marked, and nothing is said on screen. */
  | { kind: 'unknown' };

/** The web's Program page on the phone (#3422). */
export interface ProgramView {
  macrocycleNum: number;
  program: string;
  /** Never a raw id (#976). */
  name: string;
  editor: ProgramEditorTarget | null;
  summary: ProgramSummary;
  currentWeekType: MacrocycleDashboardResponse['currentWeekType'];
  /** Each week's rows, complexes expanded into their lifts and named, for the weekly sets. */
  volumeSpecs: { week: number; lift: string; sets: number }[];
  /** The muscle settings and custom lifts the weekly sets count with, as `useVolumeInputs` reads them. */
  volumeInputs: VolumeResolverInputs;
  equipment: EquipmentMarks;
}

/**
 * Reads the Program view. The dashboard and spec are load-bearing. Every other read starts
 * alongside them, is bounded by the weekly counts' time limit, and fails soft as on the web:
 * complexes (only when a row plans one) leave the row by its id, the custom programs (only for a
 * custom program) leave the heading "Custom program", and equipment marks nothing. The lift
 * metadata and custom lifts are read once, for both the equipment marks and the weekly sets.
 */
export async function loadProgramView(client: ApiClient): Promise<ProgramView | null> {
  const savedRead = inTime(client.fetchEquipment());
  const metadataRead = inTime(client.fetchAllLiftMetadata());
  // Deleted ones too, so a planned one keeps its name and is counted (#2568).
  const customLiftsRead = inTime(client.fetchCustomLifts({ includeArchived: true }));
  const current = await readMacrocycleInProgress(client);
  if (!current) return null;
  const { program, dashboard, specs } = current;
  const complexRead = specs.some((s) => complexIdOf(s.lift) !== undefined)
    ? soft(client.fetchBarbellComplexes(), [], 'complex rows show by their id')
    : Promise.resolve([]);
  const customRead = isCustomProgramId(program)
    ? soft(client.fetchCustomPrograms(), null, 'the heading says Custom program')
    : Promise.resolve([]);
  const [complexes, customPrograms, saved, metadata, customLifts] = await Promise.all([
    complexRead,
    customRead,
    savedRead,
    metadataRead,
    customLiftsRead,
  ]);
  return {
    macrocycleNum: dashboard.macrocycleNum,
    program,
    name: programDisplayName(program, customPrograms),
    editor: programEditorTarget(program),
    // The duration is this macrocycle's, with any length chosen for it (#2675).
    summary: deriveProgramSummary(withMacrocycleLength(specs, dashboard.lengthWeeks), program, complexes),
    currentWeekType: dashboard.currentWeekType,
    // A complex's round is a set of each of its lifts (#1818, #2082); one that didn't load goes by its name.
    volumeSpecs: expandComplexSlots(
      specs.map(({ week, lift, sets }) => ({ week, lift, sets })),
      (id) => complexes.find((c) => c.id === id)?.components.map((c) => c.lift),
    ).map((slot) => ({ ...slot, lift: liftDisplayName(slot.lift, complexes) })),
    volumeInputs: volumeResolverInputs(metadata, customLifts),
    equipment: equipmentMarks(saved, metadata, customLifts),
  };
}

/**
 * The web's `loadEquipmentMarker` on the phone: nothing marked for a lifter with no saved list, and
 * nothing when a read failed or ran slow, since a mark built without the stored substitutions
 * would be wrong. It marks with the lifter's current custom lifts, as the web does.
 */
function equipmentMarks(
  saved: Awaited<ReturnType<ApiClient['fetchEquipment']>> | null,
  metadata: Awaited<ReturnType<ApiClient['fetchAllLiftMetadata']>> | null,
  customLifts: Awaited<ReturnType<ApiClient['fetchCustomLifts']>> | null,
): EquipmentMarks {
  const owned = saved?.equipment;
  if (saved !== null && owned === null) return { kind: 'no-saved-list' };
  if (owned == null || metadata === null || customLifts === null) {
    console.warn('[macrocycle] an equipment read failed or ran slow: no lift is marked');
    return { kind: 'unknown' };
  }
  const current = customLifts.filter((lift) => lift.archivedAt === undefined);
  return { kind: 'marks', mark: equipmentMarker({ owned, metadata, customLifts: current }) };
}
