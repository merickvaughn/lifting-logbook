import type { ApiClient } from '@lifting-logbook/api-client';
import { complexIdOf, convertWeight, currentMaxLookup, localToday } from '@lifting-logbook/core';
import type { WeightUnit, WorkoutLiftResponse, WorkoutResponse } from '@lifting-logbook/types';
import { DEFAULT_WEIGHT_UNIT } from '@lifting-logbook/types/values';
import {
  bodyweightLift,
  currentWorkout,
  liftListing,
  liftSpecsForWorkout,
  liftsToPlan,
  macrocycleWorkouts,
  needsProgressionSettings,
  planLoggerLift,
  programDayNumber,
  progressionPlans,
  sessionDateOf,
  toCustomLiftName,
  type WarmUpSetData,
  type WorkingSetData,
  type WorkoutStatus,
} from '@lifting-logbook/view-models/logger';

/** The program a lifter with none chosen runs, as the web's `getActiveProgram` falls back to. */
const DEFAULT_PROGRAM = '5-3-1';

/**
 * Why the phone can't log a lift yet (#3054, "core sets first"): its card links to the workout on
 * the web instead. Each is a follow-up issue.
 */
export type WebOnlyReason = 'complex' | 'group' | 'modifications' | 'stages' | 'body-weight';

/** A lift the phone logs: its sets, planned and logged, as the web logger plans them. */
export interface LoggableLift {
  kind: 'sets';
  /** The lift as stored, which its sets log under. */
  lift: string;
  occurrence?: number;
  /** The lift as the web names it (a custom lift's name for its id). */
  name: string;
  isBodyweightComponent: boolean;
  warmUpImplement?: string;
  warmUpSets: WarmUpSetData[];
  workingSets: WorkingSetData[];
  /** Added for the day (#1578): its sets log with `holdsMax`, so they move no max (#1579). */
  added: boolean;
}

/** A lift only the web logs for now. */
export interface WebOnlyLift {
  kind: 'web';
  lift: string;
  name: string;
  reason: WebOnlyReason;
}

export type WorkoutLift = LoggableLift | WebOnlyLift;

/** The current workout as the screen shows and logs it. */
export interface CurrentWorkoutView {
  program: string;
  macrocycleNum: number;
  macrocycleId?: string;
  workoutNum: number;
  week: number;
  dayNumber?: number;
  /** The day its sets log under (`sessionDateOf`). */
  date: string;
  status: WorkoutStatus;
  unit: WeightUnit;
  /** The day's body weight in lbs, which a bodyweight lift's sets log against; null with no weigh-in. */
  bodyWeight: number | null;
  lifts: WorkoutLift[];
}

export type CurrentWorkoutResult =
  | { kind: 'workout'; workout: CurrentWorkoutView }
  /** Every workout in the macrocycle is logged or skipped, or there is no macrocycle. */
  | { kind: 'none'; macrocycleNum: number | null };

/** Why a lift is web-only, or none for a lift the phone logs. */
function webOnlyReason(wl: WorkoutLiftResponse, modifications: number, stages: boolean, needsWeighIn: boolean): WebOnlyReason | undefined {
  if (complexIdOf(wl.lift) !== undefined) return 'complex';
  if (wl.group !== undefined || wl.groupTiming !== undefined) return 'group';
  // A row's modifications start on, so its sets log with them (#1155); the phone has no toggles yet.
  if (modifications > 0) return 'modifications';
  if (stages) return 'stages';
  if (needsWeighIn) return 'body-weight';
  return undefined;
}

/**
 * Reads the current workout (#3054): the lifter's program, its macrocycle and spec, which workout
 * is current (`currentWorkout`, the web dashboard's Up next rule), then that workout with what plans
 * it. Each lift plans as the web logger plans it, through `planLoggerLift`. A read that fails
 * rejects, so the screen can say so and offer to read again; the progression settings and the
 * day's weigh-in fail on their own, as on the web, planning by the row and the catalog and asking
 * for the weigh-in on the web.
 */
export async function loadCurrentWorkout(
  client: ApiClient,
  {
    today = localToday(),
    keep,
  }: {
    today?: string;
    /** The workout already on screen, which a read again keeps, once a set logged on it counts it done. */
    keep?: { program: string; macrocycleNum: number; workoutNum: number };
  } = {},
): Promise<CurrentWorkoutResult> {
  const settings = await client.fetchUserSettings();
  const program = settings.activeProgram ?? DEFAULT_PROGRAM;
  const unit = settings.unit ?? DEFAULT_WEIGHT_UNIT;
  const [dashboard, specs] = await Promise.all([client.fetchMacrocycleDashboard(program), client.fetchProgramSpec(program)]);
  if (!dashboard) return { kind: 'none', macrocycleNum: null };
  const kept =
    keep?.program === program && keep.macrocycleNum === dashboard.macrocycleNum
      ? macrocycleWorkouts(dashboard, specs, today).find((w) => w.workoutNum === keep.workoutNum)
      : undefined;
  const current = kept ?? currentWorkout(dashboard, specs, today);
  if (!current) return { kind: 'none', macrocycleNum: dashboard.macrocycleNum };

  const [workout, maxes, customLifts] = await Promise.all([
    client.fetchWorkout(program, current.workoutNum),
    client.fetchTrainingMaxes(program),
    // Deleted lifts too, so a planned or logged one keeps its name, as on the web (#1293).
    client.fetchCustomLifts({ includeArchived: true }),
  ]);
  if (!workout) throw new Error(`Workout ${current.workoutNum} was not found.`);

  const liftSpecs = liftSpecsForWorkout(workout, specs);
  const toPlan = liftsToPlan(workout, liftSpecs, today);
  const bodyweightLifts = workout.lifts.map((wl) => bodyweightLift(wl.lift, customLifts));
  const date = sessionDateOf(workout);
  const [progressionSettings, bodyWeight] = await Promise.all([
    needsProgressionSettings(toPlan, liftSpecs)
      ? client.fetchAllLiftMetadata().then(
          (liftMetadata) => ({ user: settings, customLifts, liftMetadata }),
          () => null,
        )
      : null,
    bodyweightLifts.some(Boolean) ? dayBodyWeight(client, date) : null,
  ]);
  const progressions = progressionPlans(workout, liftSpecs, maxes, toPlan, progressionSettings);
  const maxFor = currentMaxLookup(maxes);
  const name = liftListing(
    workout.lifts.map((l) => l.lift),
    customLifts.map(toCustomLiftName),
  );

  const lifts = workout.lifts.map((wl, i): WorkoutLift => {
    const spec = liftSpecs[i];
    const bodyweight = bodyweightLifts[i];
    const named = { lift: wl.lift, name: name(wl.lift) };
    const planned = planLoggerLift({
      workoutLift: wl,
      spec,
      liftMax: maxFor(wl.lift)?.weight ?? 0,
      progression: progressions[i],
      unit,
      ...(bodyweight !== undefined && bodyWeight !== null && { bodyWeight }),
    });
    const stages = !!wl.lastSet || planned.workingSets.some((s) => s.stagePlan !== undefined);
    const modifications = wl.replaces ? 0 : (spec?.modifications?.length ?? 0);
    const allLogged = planned.workingSets.length > 0 && planned.workingSets.every((s) => s.existing);
    const reason = webOnlyReason(wl, modifications, stages, bodyweight !== undefined && bodyWeight === null && !allLogged);
    if (reason) return { kind: 'web', ...named, reason };
    return {
      kind: 'sets',
      ...named,
      ...(wl.occurrence ? { occurrence: wl.occurrence } : {}),
      isBodyweightComponent: bodyweight !== undefined,
      ...(bodyweight?.implement !== undefined && { warmUpImplement: bodyweight.implement }),
      warmUpSets: planned.warmUpSets,
      workingSets: planned.workingSets,
      added: wl.added === true,
    };
  });

  const dayNumber = typeof workout.offset === 'number' ? programDayNumber(specs, workout.offset) : undefined;
  return {
    kind: 'workout',
    workout: {
      program,
      macrocycleNum: workout.macrocycleNum,
      ...(workout.macrocycleId !== undefined && { macrocycleId: workout.macrocycleId }),
      workoutNum: current.workoutNum,
      week: workout.week,
      ...(dayNumber !== undefined && { dayNumber }),
      date,
      status: current.status,
      unit,
      bodyWeight,
      lifts,
    },
  };
}

/**
 * The weigh-in on the workout's own day in lbs, as the web logger reads it: "latest" would be a
 * later day's once one exists. A failed read is no weigh-in, which sends the lift to the web.
 */
function dayBodyWeight(client: ApiClient, date: string): Promise<number | null> {
  return client.fetchBodyWeights({ from: date, to: date }).then(
    (entries) => {
      const entry = entries[0];
      return entry ? convertWeight(entry.weight, entry.unit, 'lbs') : null;
    },
    () => null,
  );
}

/** The workout on the web, for the parts the phone can't log yet. */
export function workoutWebPath(workout: Pick<WorkoutResponse, 'macrocycleNum'> & { workoutNum: number }): string {
  return `/macrocycle/${workout.macrocycleNum}/workout/${workout.workoutNum}`;
}
