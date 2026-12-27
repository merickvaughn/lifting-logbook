import { currentMaxLookup, lookupByLift, lookupLift, resolveProgression, storedLiftProgression } from '@lifting-logbook/core';
import type {
  CustomLiftResponse,
  LiftingProgramSpecResponse,
  LiftMetadataResponse,
  TrainingMaxResponse,
  UserSettingsResponse,
  WorkoutResponse,
} from '@lifting-logbook/types';
import type { ProgressionPlan } from './workoutPlan';
import { effectiveDateOf } from './workoutStatus';

// Each of a workout's lifts' progression plan (#1211), from reads the caller makes. Moved from
// apps/web's `loadProgressionPlans`, which keeps the reads, so the web and mobile loggers plan a
// lift by the same rule (#3054, ADR-050 decision 6).

type PlannedWorkout = Pick<WorkoutResponse, 'lifts' | 'date' | 'overrideDate'>;

/** The lifter's settings a lift with no progression on its row resolves from. */
export interface ProgressionSettings {
  user: Pick<UserSettingsResponse, 'defaultProgression' | 'defaultWeightIncrement'>;
  /** The lifter's own lifts: a custom lift named like a catalog one has no catalog default. */
  customLifts: readonly CustomLiftResponse[];
  /** The lifter's lift settings, each lift's own progression. */
  liftMetadata: readonly LiftMetadataResponse[];
}

/** Each lift with no spec row that the workout logged, index-aligned with `workout.lifts`. */
function loggedOffProgram(
  workout: PlannedWorkout,
  liftSpecs: readonly (LiftingProgramSpecResponse | undefined)[],
): boolean[] {
  return workout.lifts.map((wl, i) => !liftSpecs[i] && !wl.planned && wl.sets.length > 0);
}

/** Whether {@link liftsToPlan} reads `today`: some lift with no spec row is logged. */
export function liftsToPlanReadToday(
  workout: PlannedWorkout,
  liftSpecs: readonly (LiftingProgramSpecResponse | undefined)[],
): boolean {
  return loggedOffProgram(workout, liftSpecs).some(Boolean);
}

/**
 * Which of a workout's lifts get a plan, index-aligned with `workout.lifts`. In a workout dated
 * before `today`, a lift with no spec row that it logged keeps its logged sets as they are, with no
 * plan and no reads for it, so a finished workout stays read-only. Today's, or a later one, still
 * plans the sets the lift has left. `today` may be null where {@link liftsToPlanReadToday} is false.
 */
export function liftsToPlan(
  workout: PlannedWorkout,
  liftSpecs: readonly (LiftingProgramSpecResponse | undefined)[],
  today: string | null,
): boolean[] {
  const offProgram = loggedOffProgram(workout, liftSpecs);
  const past = today !== null && offProgram.some(Boolean) && effectiveDateOf(workout).slice(0, 10) < today;
  return offProgram.map((logged) => !(past && logged));
}

/** Whether any lift to plan needs the lifter's settings: its row names no progression type. */
export function needsProgressionSettings(
  toPlan: readonly boolean[],
  liftSpecs: readonly (LiftingProgramSpecResponse | undefined)[],
): boolean {
  return toPlan.some((plans, i) => plans && !liftSpecs[i]?.progression);
}

/**
 * Each lift's progression plan, index-aligned with `workout.lifts`; undefined where
 * {@link liftsToPlan} plans none. A lift's type, range and increment resolve from its spec row, then
 * its own value, the lifter's default and the catalog's (`resolveProgression`), finding its own
 * value with `lookupByLift` as `updateMaxes` does. With `settings` null (not needed, or the read
 * failed) a lift resolves from its row and the catalog. A `double` lift plans from its last session,
 * which the workout carries on each lift (`WorkoutLiftResponse.lastSession`, #1252); without one it
 * plans as right after a bump.
 */
export function progressionPlans(
  workout: PlannedWorkout,
  liftSpecs: readonly (LiftingProgramSpecResponse | undefined)[],
  maxes: readonly Pick<TrainingMaxResponse, 'lift' | 'weight' | 'dateUpdated'>[],
  toPlan: readonly boolean[],
  settings: ProgressionSettings | null,
): (ProgressionPlan | undefined)[] {
  const metaFor = settings && lookupByLift(settings.liftMetadata.map((m) => [m.lift, m] as const));
  const maxFor = currentMaxLookup(maxes);
  return workout.lifts.map((wl, i) => {
    if (!toPlan[i]) return undefined;
    const spec = liftSpecs[i];
    const { builtIn, custom } = lookupLift(wl.lift, settings?.customLifts ?? []);
    const meta = metaFor?.(wl.lift);
    const { type, repsLow, repsHigh, increment } = resolveProgression(
      spec,
      meta && storedLiftProgression(meta),
      settings?.user.defaultProgression,
      custom ? undefined : builtIn,
      settings?.user.defaultWeightIncrement,
    );
    const lastSession = type === 'double' ? wl.lastSession : undefined;
    const maxDate = maxFor(wl.lift)?.dateUpdated;
    return {
      rule: { type, repsLow, repsHigh, increment },
      ...(maxDate !== undefined && { maxDate }),
      ...(lastSession && { lastSession }),
    };
  });
}
