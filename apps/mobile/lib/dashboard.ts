import type { ApiClient } from '@lifting-logbook/api-client';
import { complexIdOf, localToday } from '@lifting-logbook/core';
import type { BarbellComplexResponse, CustomLiftResponse, WeightUnit } from '@lifting-logbook/types';
import { DEFAULT_WEIGHT_UNIT } from '@lifting-logbook/types/values';
import {
  buildDashboardWeeks,
  dashboardMesocycleWeeks,
  findUpNext,
  type WeekRow,
  type WorkoutCell,
} from '@lifting-logbook/view-models/dashboard';

import { DEFAULT_PROGRAM } from '../workout';

/** The workout the Today tab's Up next card offers: the one the Workout tab opens. */
export interface UpNext {
  cell: WorkoutCell;
  /** Partly logged and not ended: the Workout tab carries on with it (#2850). */
  underWay: boolean;
}

export type DashboardResult =
  /** No macrocycle under way: none started yet, or the last one deleted or switched away from. */
  | { kind: 'none' }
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
      /** The custom lifts didn't load, so a custom lift shows by its id. */
      customLiftsFailed: boolean;
    };

/**
 * Reads the macrocycle dashboard as the web's dashboard page reads it (#3195): the lifter's
 * program, its dashboard, spec and maxes, then the complexes when a row names one. The weeks come
 * from `buildDashboardWeeks`, the web page's own rules. A read the weeks can't do without rejects,
 * so the screen can say so and offer to read again. The custom lifts only name and weigh rows, so
 * their read fails on its own: a custom lift then shows by its id, and the screen says why.
 *
 * Up next is the workout the Workout tab opens (`loadCurrentWorkout` in `../workout.ts`): the last
 * workout with a set logged while it isn't ended or skipped, else the web's Up next. The dashboard
 * carries no ended mark, so that workout is read; change both rules together.
 */
export async function loadDashboard(client: ApiClient): Promise<DashboardResult> {
  const today = localToday();
  const settings = await client.fetchUserSettings();
  const program = settings.activeProgram ?? DEFAULT_PROGRAM;
  const unit = settings.unit ?? DEFAULT_WEIGHT_UNIT;
  // Started with the dashboard, and awaited only once there is a macrocycle, so with none a
  // deleted program's failed spec read isn't this read's failure.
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
  const dashboard = await client.fetchMacrocycleDashboard(program);
  if (!dashboard) return { kind: 'none' };
  const [programSpecs, maxes, customLifts] = await Promise.all([specsRead, maxesRead, customLiftsRead]);
  // A complex the read can't name is shown and counted under a placeholder, as on the web.
  const complexes: BarbellComplexResponse[] = programSpecs.some((s) => complexIdOf(s.lift) !== undefined)
    ? await client.fetchBarbellComplexes().catch(() => [])
    : [];

  const { weeks } = buildDashboardWeeks({
    dashboard,
    programSpecs,
    maxes,
    complexes,
    customLifts: customLifts ?? [],
    unit,
    today,
  });
  const cells = weeks.flatMap((w) => w.workouts);
  const lastLogged = [...cells].reverse().find((c) => c.status === 'completed');
  const lastWorkout = lastLogged ? await client.fetchWorkout(program, lastLogged.workoutNum) : null;
  const underWay = lastLogged !== undefined && lastWorkout?.ended === false && !lastWorkout.skipped;
  const next = underWay ? lastLogged : findUpNext(weeks);
  return {
    kind: 'dashboard',
    macrocycleNum: dashboard.macrocycleNum,
    weeks,
    unit,
    today,
    mesocycleWeeks: dashboardMesocycleWeeks(program),
    ...(next && { upNext: { cell: next, underWay } }),
    customLiftsFailed: customLifts === null,
  };
}
