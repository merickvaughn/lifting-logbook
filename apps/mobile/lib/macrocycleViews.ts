import type { ApiClient } from '@lifting-logbook/api-client';
import { complexIdOf, expandComplexSlots, localToday, withMacrocycleLength } from '@lifting-logbook/core';
import type { BarbellComplexResponse, LiftingProgramSpecResponse, MacrocycleDashboardResponse } from '@lifting-logbook/types';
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
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';

import { useApiClient } from '../api';
import { programOf } from './program';
import { useLatestRequest } from './useLatestRequest';
import { inTime } from './useVolumeInputs';

/** A view's read: loading, failed (with Try again), or loaded, where `null` means no macrocycle is in progress. */
export type ViewLoad<T> = { status: 'loading' } | { status: 'error' } | { status: 'loaded'; view: T | null };

/**
 * Reads a view when its screen opens, again each time it comes back into focus (from the program
 * editor or the equipment settings, which change what it shows) and when the app comes back from
 * the web, where a swap may have been chosen. Those re-reads keep what's on screen until they
 * answer, and a failed one leaves it there. `retry` reads again from the loading state. Only the
 * newest read may set state. A failed read warns `[macrocycle] <what> read failed`.
 */
export function useMacrocycleView<T>(what: string, load: (client: ApiClient) => Promise<T | null>): { load: ViewLoad<T>; retry: () => void } {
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
          console.warn(`[macrocycle] ${what} read failed`, err);
          setState((shown) => (shown.status === 'loaded' ? shown : { status: 'error' }));
        },
      );
    },
    [client, requests, what],
  );
  useFocusEffect(
    useCallback(() => {
      read(true);
      return requests.invalidate;
    }, [read, requests]),
  );
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (next) => {
      if (next === 'active') read(true);
    });
    return () => subscription.remove();
  }, [read]);
  const retry = useCallback(() => read(false), [read]);
  return { load: state, retry };
}

/** The macrocycle in progress, as both views read it: the lifter's program, its dashboard and spec. */
interface Current {
  program: string;
  dashboard: MacrocycleDashboardResponse;
  specs: LiftingProgramSpecResponse[];
}

/**
 * Reads what both views need, as the web's pages do. `null` when no macrocycle is in progress.
 * These reads are load-bearing: a failure rejects, and the screen offers to read again.
 */
async function readCurrent(client: ApiClient): Promise<Current | null> {
  const program = programOf(await client.fetchUserSettings());
  // Read alongside the dashboard, but a failure counts only once a macrocycle is known to be in
  // progress, as `loadLengthChange` does.
  const specRead = client.fetchProgramSpec(program);
  specRead.catch(() => undefined);
  const dashboard = await client.fetchMacrocycleDashboard(program);
  if (!dashboard) return null;
  return { program, dashboard, specs: await specRead };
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
  const current = await readCurrent(client);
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
    durationWeeks: deriveProgramSummary(specs, program).durationWeeks,
    phaseStyle: meta.phaseStyle === 'mesocycle' ? 'mesocycle' : 'week',
    phases: deriveProgramPhases(days, dashboard, localToday(), meta),
  };
}

/** What marks a lift the lifter's equipment can't do, or why nothing is marked. */
export type EquipmentMarks =
  | { kind: 'marks'; mark: (lift: string) => LiftEquipmentMark | undefined }
  /** No list saved: the view asks for one, as the web does (#2534). */
  | { kind: 'no-saved-list' }
  /** A read failed or ran slow: nothing is marked, and nothing is said. */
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
  equipment: EquipmentMarks;
}

/**
 * Reads the Program view. Past the dashboard and spec, every read fails soft as on the web:
 * complexes (only when a row plans one) leave the row by its id, the custom programs (only for a
 * custom program) leave the heading "Custom program", and equipment marks nothing.
 */
export async function loadProgramView(client: ApiClient): Promise<ProgramView | null> {
  const current = await readCurrent(client);
  if (!current) return null;
  const { program, dashboard, specs } = current;
  const complexRead: Promise<BarbellComplexResponse[]> = specs.some((s) => complexIdOf(s.lift) !== undefined)
    ? client.fetchBarbellComplexes().catch((err: unknown) => {
        console.warn('[macrocycle] complexes read failed, complex rows show by their id', err);
        return [];
      })
    : Promise.resolve([]);
  const customRead = isCustomProgramId(program)
    ? client.fetchCustomPrograms().catch((err: unknown) => {
        console.warn('[macrocycle] custom programs read failed, the heading says Custom program', err);
        return null;
      })
    : Promise.resolve([]);
  const [complexes, customPrograms, equipment] = await Promise.all([complexRead, customRead, readEquipmentMarks(client)]);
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
    equipment,
  };
}

/** The web's `EquipmentNote` text for a program's lift (#2288), without its swap chooser (#3501). */
export function equipmentNoteText(mark: LiftEquipmentMark): string {
  if (mark.swap !== undefined) return `Needs ${mark.needs}. Your workouts use ${mark.swap} instead.`;
  if (mark.suggestions.length === 0) return `Needs ${mark.needs}. No lift for the same muscles fits the equipment you have.`;
  return `Needs ${mark.needs}.`;
}

/**
 * The web's `loadEquipmentMarker` on the phone: nothing marked for a lifter with no saved list, and
 * nothing when a read fails or runs slow, since a mark built without the stored substitutions
 * would be wrong.
 */
async function readEquipmentMarks(client: ApiClient): Promise<EquipmentMarks> {
  const saved = await inTime(client.fetchEquipment());
  if (saved === null) return { kind: 'unknown' };
  if (saved.equipment === null) return { kind: 'no-saved-list' };
  const [metadata, customLifts] = await Promise.all([inTime(client.fetchAllLiftMetadata()), inTime(client.fetchCustomLifts())]);
  if (metadata === null || customLifts === null) return { kind: 'unknown' };
  return { kind: 'marks', mark: equipmentMarker({ owned: saved.equipment, metadata, customLifts }) };
}
