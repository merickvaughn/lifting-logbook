import type { ApiClient } from '@lifting-logbook/api-client';
import { complexIdOf, localToday, macrocycleLengthStepWeeks } from '@lifting-logbook/core';
import type { BarbellComplexResponse, CustomLiftResponse, WeightUnit } from '@lifting-logbook/types';
import { DEFAULT_WEIGHT_UNIT } from '@lifting-logbook/types/values';
import {
  buildDashboardWeeks,
  dashboardMesocycleWeeks,
  weeksWithVolume,
  type WeekRow,
  type WorkoutCell,
} from '@lifting-logbook/view-models/dashboard';
import { currentLengthWeeks } from '@lifting-logbook/view-models';
import { currentWorkoutCandidates, isUnderWay } from '@lifting-logbook/view-models/logger';
import type { Href } from 'expo-router';

import { workoutWebPath } from '../workout';
import { programOf } from './program';
import { inTime } from './useVolumeInputs';

/** "Day N · " for a workout the program numbers by day, else nothing: how a card leads its date. */
export function dayPrefix(cell: Pick<WorkoutCell, 'dayNumber'>): string {
  return cell.dayNumber !== undefined ? `Day ${cell.dayNumber} · ` : '';
}

/** A workout's detail screen (#3420). */
export function workoutDetailHref(macrocycleNum: number, workoutNum: number): Href {
  return {
    pathname: '/macrocycle/[macrocycleNum]/workout/[workoutNum]',
    params: { macrocycleNum: String(macrocycleNum), workoutNum: String(workoutNum) },
  };
}

/** The web's lift page under a workout, until the phone has its own lift detail (#3423). */
export function liftDetailWebPath(macrocycleNum: number, workoutNum: number, lift: string): string {
  return `${workoutWebPath({ macrocycleNum, workoutNum })}/detail/${encodeURIComponent(lift)}`;
}

/**
 * How the Up next card and the grid show the Workout tab's workout, so the two say the same: one
 * under way is In progress with Continue logging, rather than the "Completed" the dashboard counts
 * a workout with any set logged as.
 */
export function startShown(cell: Pick<WorkoutCell, 'status'>, underWay: boolean): {
  status: WorkoutCell['status'] | 'partial';
  startLabel: string;
} {
  return underWay ? { status: 'partial', startLabel: 'Continue logging' } : { status: cell.status, startLabel: 'Start Logging' };
}

/** The workout the Today tab's Up next card offers: the one the Workout tab opens. */
export interface UpNext {
  cell: WorkoutCell;
  /** Partly logged and not ended: the Workout tab carries on with it (#2850). */
  underWay: boolean;
}

export type DashboardResult =
  /**
   * No macrocycle under way: none started yet, or the last one deleted or switched away from.
   * `hasTrainingMaxes` says whether the lifter has set up the program: one with none is offered
   * Get Started, one with maxes Programs, as the web's macrocycle page sends them (#3280).
   */
  | { kind: 'none'; hasTrainingMaxes: boolean }
  | {
      kind: 'dashboard';
      macrocycleNum: number;
      weeks: WeekRow[];
      unit: WeightUnit;
      today: string;
      /** Weeks per dashboard block, 1 for a flat program (`dashboardMesocycleWeeks`). */
      mesocycleWeeks: number;
      /** Undefined when every workout is logged or skipped. */
      upNext?: UpNext;
      /** The custom lifts didn't load, so a custom lift shows by its id and isn't counted. */
      customLiftsFailed: boolean;
      /** The muscle settings didn't load in time, so lifts are counted by their built-in muscles. */
      muscleSettingsFailed: boolean;
      /** Workouts with sets logged that no week lists, so their sets aren't counted (#1019). */
      unlistedLogged: { workoutNum: number; sets: number }[];
      /**
       * The macrocycle's length, for the Length card (#3449): its weeks, the weeks a length is typed
       * in, and the last workout's day. Absent when the program's length can't be changed.
       */
      length?: { weeks: number; stepWeeks: number; lastDate: string | null };
    };

/**
 * Reads the macrocycle dashboard as the web's dashboard page reads it (#3195): the lifter's
 * program, its dashboard, spec and maxes, and the complexes when a row names one. The weeks come
 * from `buildDashboardWeeks`, the web page's own rules. A read the weeks can't do without rejects,
 * so the screen can say so and offer to read again. The custom lifts only name and weigh rows, so
 * their read fails on its own: a custom lift then shows by its id, and the screen says why. Each
 * week's working sets are counted as on the web (`weeksWithVolume`, #3198), with the lifter's muscle
 * settings when they load in time, else by built-in muscles, and the screen says so.
 *
 * Up next is the workout the Workout tab opens (`loadCurrentWorkout` in `../workout.ts`), chosen by
 * the same `currentWorkoutCandidates` and `isUnderWay`: the last workout with a set logged while it
 * is under way, else the web's Up next. The dashboard carries no ended mark, so that workout is
 * read. Its read fails on its own, offering the web's Up next: the weeks don't need it.
 */
export async function loadDashboard(client: ApiClient): Promise<DashboardResult> {
  const today = localToday();
  const settings = await client.fetchUserSettings();
  const program = programOf(settings);
  const unit = settings.unit ?? DEFAULT_WEIGHT_UNIT;
  // Started with the dashboard, and the spec and complexes awaited only once there is a macrocycle,
  // so with none a deleted program's failed spec read isn't this read's failure. The maxes are
  // awaited either way: with no macrocycle they choose the card's offer, and their failed read fails
  // this one (#3280, #1550). A lifter with no macrocycle makes the other reads for nothing, the
  // price of not waiting a round trip for the dashboard.
  const later = <T>(read: Promise<T>) => {
    read.catch(() => undefined);
    return read;
  };
  const specsRead = later(client.fetchProgramSpec(program));
  const maxesRead = later(client.fetchTrainingMaxes(program));
  const customLiftsRead = client.fetchCustomLifts({ includeArchived: true }).then(
    (lifts): CustomLiftResponse[] | null => lifts,
    () => null,
  );
  // The muscle settings only count the weekly sets, so a failed or slow read counts without them,
  // as the web does (#3198).
  // fallback-covered-by: apps/mobile/todayDashboard.test.tsx ("counts by built-in muscles when the muscle settings don't load")
  const overridesRead = inTime(client.fetchAllLiftMetadata());
  // Read once the spec names a complex, alongside the dashboard. A complex the read can't name is
  // shown under a placeholder, as on the web.
  // fallback-covered-by: apps/mobile/todayDashboard.test.tsx ("still shows the grid when the complexes don't load")
  const complexesRead = later(
    specsRead.then((specs): Promise<BarbellComplexResponse[]> | BarbellComplexResponse[] =>
      specs.some((s) => complexIdOf(s.lift) !== undefined) ? client.fetchBarbellComplexes().catch(() => []) : [],
    ),
  );
  const dashboard = await client.fetchMacrocycleDashboard(program);
  // A failed maxes read fails the whole read, as on the web: offering Get Started on a failed read
  // could lead to new maxes written over stored ones (#1550).
  if (!dashboard) return { kind: 'none', hasTrainingMaxes: (await maxesRead).length > 0 };
  const [programSpecs, maxes, customLifts, complexes, overrides] = await Promise.all([
    specsRead,
    maxesRead,
    customLiftsRead,
    complexesRead,
    overridesRead,
  ]);

  const built = buildDashboardWeeks({
    dashboard,
    programSpecs,
    maxes,
    complexes,
    customLifts: customLifts ?? [],
    unit,
    today,
  });
  const weeks = weeksWithVolume(built, overrides ?? [], customLifts ?? []);
  const { lastLogged, upNext } = currentWorkoutCandidates(dashboard, programSpecs, today);
  // fallback-covered-by: apps/mobile/todayDashboard.test.tsx ("offers the next workout when the workout under way can't be read")
  const lastWorkout = lastLogged ? await client.fetchWorkout(program, lastLogged.workoutNum).catch(() => null) : null;
  const underWay = lastLogged !== undefined && isUnderWay(lastWorkout);
  const nextNum = underWay ? lastLogged.workoutNum : upNext?.workoutNum;
  const next = weeks.flatMap((w) => w.workouts).find((c) => c.workoutNum === nextNum);
  const stepWeeks = macrocycleLengthStepWeeks(program, programSpecs);
  return {
    kind: 'dashboard',
    macrocycleNum: dashboard.macrocycleNum,
    weeks,
    unit,
    today,
    mesocycleWeeks: dashboardMesocycleWeeks(program),
    ...(next && { upNext: { cell: next, underWay } }),
    customLiftsFailed: customLifts === null,
    muscleSettingsFailed: overrides === null,
    unlistedLogged: built.unlistedLogged,
    // As the web's card: none for a program whose length can't be changed.
    ...(stepWeeks > 0 && {
      length: { weeks: currentLengthWeeks(program, programSpecs, dashboard.lengthWeeks), stepWeeks, lastDate: built.lastDate },
    }),
  };
}

/** One of the dashboard's quick links: the app's own screen, or the web page where the app has none. */
export type QuickLink = { label: string } & ({ href: Href } | { web: string });

/**
 * The web dashboard's quick links, in its order (#3198): each opens the app's own screen where
 * there is one, else the web page, which the Today tab says before the tap.
 */
export function quickLinks(macrocycleNum: number): QuickLink[] {
  return [
    // The app's own screens since #3422.
    { label: 'Current Program', href: { pathname: '/macrocycle/[macrocycleNum]/program', params: { macrocycleNum: String(macrocycleNum) } } },
    { label: 'Macrocycle Plan', href: { pathname: '/macrocycle/[macrocycleNum]/plan', params: { macrocycleNum: String(macrocycleNum) } } },
    { label: 'Training Maxes', href: '/settings/training-maxes' },
    { label: 'Strength Goals', href: '/settings/strength-goals' },
    { label: 'Focus Work', web: '/programs/focus' },
    { label: 'Lift History', href: '/history' },
    { label: 'Non-cycle Workout', href: '/non-cycle/new' },
    { label: 'Program Catalog', href: '/programs' },
  ];
}
