import type { ApiClient } from '@lifting-logbook/api-client';
import { complexIdOf, convertWeight, currentMaxLookup, localToday } from '@lifting-logbook/core';
import type { WeightUnit, WorkoutLiftResponse, WorkoutResponse } from '@lifting-logbook/types';
import { DEFAULT_WEIGHT_UNIT } from '@lifting-logbook/types/values';
import {
  bodyweightLift,
  currentWorkoutCandidates,
  liftListing,
  liftSpecsForWorkout,
  liftsToPlan,
  needsProgressionSettings,
  NO_DAY_EDITS,
  planLoggerLift,
  programDayNumber,
  progressionPlans,
  sessionDateOf,
  setKey,
  toCustomLiftName,
  type DayState,
  type LiftData,
  type LoggedSet,
  type WarmUpSetData,
  type WorkingSetData,
  type WorkoutStatus,
} from '@lifting-logbook/view-models/logger';

/**
 * The program a lifter with none chosen runs. The web's `getActiveProgram`
 * (`apps/web/lib/active-program.ts`) falls back to the same, unless its server sets
 * `DEFAULT_PROGRAM`, which a phone build can't read; change both together.
 */
export const DEFAULT_PROGRAM = '5-3-1';

/**
 * Why the phone can't log a lift yet (#3054, "core sets first"): its card links to the workout on
 * the web instead. Each is a follow-up issue (#3107). `extra` is a lift with no row in the day's
 * program that wasn't added for the day: focus work, whose sets the web holds (#2232), or a lift
 * logged off the plan.
 */
export type WebOnlyReason = 'complex' | 'group' | 'modifications' | 'stages' | 'body-weight' | 'extra';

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
  /**
   * How many of `workingSets` the plan has; those after them are sets logged past the plan (on the
   * web, #1579), which show only while logged: the phone can't add one, so one removed goes.
   */
  plannedSets: number;
  /** Added for the day (#1578): its sets log with `holdsMax`, so they move no max (#1579). */
  added: boolean;
  /** The planned slot a swapped lift stands in, which its first set records (#2288, #2533). */
  replaces?: string;
  replacesOccurrence?: number;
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
  /** No macrocycle under way: none started yet, or the last one deleted or switched away from. */
  | { kind: 'none'; reason: 'no-macrocycle' }
  /** Every workout in the macrocycle is logged or skipped. */
  | { kind: 'none'; reason: 'all-done'; macrocycleNum: number };

/**
 * Why a lift is web-only before it is planned: what the phone never plans (a complex, a group, a
 * row with modifications on, a lift with no row that wasn't added), or none.
 */
function unplannedReason(wl: WorkoutLiftResponse, hasRow: boolean, rowModifications: number): WebOnlyReason | undefined {
  if (complexIdOf(wl.lift) !== undefined) return 'complex';
  if (wl.group !== undefined || wl.groupTiming !== undefined) return 'group';
  // A row's modifications start on, so its sets log with them (#1155); the phone has no toggles yet.
  if (rowModifications > 0) return 'modifications';
  if (!hasRow && wl.added !== true) return 'extra';
  return undefined;
}

/**
 * Reads the current workout (#3054): the lifter's program, its macrocycle and spec, then the two
 * workouts the current one is chosen from (`currentWorkoutCandidates`). The last workout with a
 * set logged is current while it isn't ended (#2850) or skipped, so a lifter partway through stays
 * on it; otherwise the web dashboard's Up next is. Each lift plans as the web logger plans it,
 * through `planLoggerLift`. A read that fails rejects, so the screen can say so and offer to read
 * again; the progression settings and the day's weigh-in fail on their own, as on the web, planning
 * by the row and the catalog and asking for the weigh-in on the web.
 */
export async function loadCurrentWorkout(client: ApiClient): Promise<CurrentWorkoutResult> {
  const today = localToday();
  const settings = await client.fetchUserSettings();
  const program = settings.activeProgram ?? DEFAULT_PROGRAM;
  const unit = settings.unit ?? DEFAULT_WEIGHT_UNIT;
  // The reads that need only the program start with the dashboard. They're awaited once there is a
  // workout to plan, so with no macrocycle their failure (a deleted program's spec, say) isn't this
  // read's: the lifter is sent to start one, not told to check the connection.
  const later = <T>(read: Promise<T>) => {
    read.catch(() => undefined);
    return read;
  };
  const specsRead = later(client.fetchProgramSpec(program));
  const maxesRead = later(client.fetchTrainingMaxes(program));
  // Deleted lifts too, so a planned or logged one keeps its name, as on the web (#1293).
  const customLiftsRead = later(client.fetchCustomLifts({ includeArchived: true }));
  const dashboard = await client.fetchMacrocycleDashboard(program);
  if (!dashboard) return { kind: 'none', reason: 'no-macrocycle' };
  const specs = await specsRead;
  const { lastLogged, upNext } = currentWorkoutCandidates(dashboard, specs, today);

  const [lastWorkout, nextWorkout, maxes, customLifts] = await Promise.all([
    lastLogged ? client.fetchWorkout(program, lastLogged.workoutNum) : null,
    upNext ? client.fetchWorkout(program, upNext.workoutNum) : null,
    maxesRead,
    customLiftsRead,
  ]);
  const underWay = lastLogged && lastWorkout?.ended === false && !lastWorkout.skipped;
  const current = underWay ? { ...lastLogged, status: 'partial' as const } : upNext;
  const workout = underWay ? lastWorkout : nextWorkout;
  if (!current) return { kind: 'none', reason: 'all-done', macrocycleNum: dashboard.macrocycleNum };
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
    const unplanned = unplannedReason(wl, spec !== undefined, wl.replaces ? 0 : (spec?.modifications?.length ?? 0));
    if (unplanned) return { kind: 'web', ...named, reason: unplanned };
    const planned = planLoggerLift({
      workoutLift: wl,
      spec,
      liftMax: maxFor(wl.lift)?.weight ?? 0,
      progression: progressions[i],
      unit,
      ...(bodyweight !== undefined && bodyWeight !== null && { bodyWeight }),
    });
    // The web's toggles start from the last logged set's modifications, so its next sets carry them.
    if (planned.workingSets.some((s) => s.existing?.modifications?.length)) return { kind: 'web', ...named, reason: 'modifications' };
    if (wl.lastSet || planned.workingSets.some((s) => s.stagePlan !== undefined)) return { kind: 'web', ...named, reason: 'stages' };
    const allLogged = planned.workingSets.length > 0 && planned.workingSets.every((s) => s.existing);
    if (bodyweight !== undefined && bodyWeight === null && !allLogged) return { kind: 'web', ...named, reason: 'body-weight' };
    return {
      kind: 'sets',
      ...named,
      ...(wl.occurrence ? { occurrence: wl.occurrence } : {}),
      ...(wl.replaces !== undefined && {
        replaces: wl.replaces,
        ...(wl.replacesOccurrence !== undefined && { replacesOccurrence: wl.replacesOccurrence }),
      }),
      isBodyweightComponent: bodyweight !== undefined,
      ...(bodyweight?.implement !== undefined && { warmUpImplement: bodyweight.implement }),
      warmUpSets: planned.warmUpSets,
      workingSets: planned.workingSets,
      plannedSets: planned.workSets.length,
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

/** How a set stands on screen: its stored record, from a write here or else the read (`useSetLogger`). */
export type RecordOf = (key: string, existing: LoggedSet | undefined) => LoggedSet | undefined;

/** Whether `set` was logged past the lift's plan, which only the web logger adds (#1579). */
export function pastPlan(lift: Pick<LoggableLift, 'workingSets' | 'plannedSets'>, set: Pick<WorkingSetData, 'setNum'>): boolean {
  return lift.workingSets.findIndex((s) => s.setNum === set.setNum) >= lift.plannedSets;
}

/** A lift's sets the screen shows: the planned ones, and those past the plan while still logged. */
export function shownSets(lift: LoggableLift, recordOf: RecordOf): WorkingSetData[] {
  return lift.workingSets.filter((s, i) => i < lift.plannedSets || recordOf(setKey(lift, s.setNum), s.existing) !== undefined);
}

/** The keys of the sets a read shows stored, whose held idempotency keys are spent (`useSetLogger`). */
export function storedKeys(result: CurrentWorkoutResult): string[] {
  if (result.kind !== 'workout') return [];
  return result.workout.lifts.flatMap((l) => (l.kind === 'sets' ? l.workingSets.filter((s) => s.existing).map((s) => setKey(l, s.setNum)) : []));
}

/**
 * The lifts the phone logs as the web logger's rules read them (`LiftData`), with each set as it
 * stands on screen (`recordOf`), so finishing counts sets as the web does (#3108), and the first set
 * still to log, by its lift's place in `lifts`, which the screen opens at (#3121).
 */
export function loggedState(
  lifts: readonly WorkoutLift[],
  recordOf: RecordOf,
): { lifts: LiftData[]; state: DayState; next?: { index: number; key: string } } {
  const data: LiftData[] = [];
  const loggedSets = new Map<string, LoggedSet>();
  let next: { index: number; key: string } | undefined;
  for (const [index, l] of lifts.entries()) {
    if (l.kind !== 'sets') continue;
    const workingSets = shownSets(l, recordOf);
    data.push({
      lift: l.lift,
      ...(l.occurrence !== undefined && { occurrence: l.occurrence }),
      isBodyweightComponent: l.isBodyweightComponent,
      warmUpSets: l.warmUpSets,
      workingSets,
      ...(l.added && { added: true as const }),
    });
    for (const s of workingSets) {
      const key = setKey(l, s.setNum);
      const record = recordOf(key, s.existing);
      if (record) loggedSets.set(key, record);
      else next ??= { index, key };
    }
  }
  return { lifts: data, state: { loggedSets, dayEdits: NO_DAY_EDITS }, ...(next && { next }) };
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
