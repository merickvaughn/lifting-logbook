import { formatWeight, isBodyweightLift, liftClassificationFor, liftOccurrenceKey } from '@lifting-logbook/core';
import type { BodyweightFlaggedLift, ClassifiableLift, TimerLiftPlan } from '@lifting-logbook/core';
import type {
  BarbellComplexResponse,
  ComplexInterval,
  GroupTiming,
  FocusDayPlanResponse,
  LiftingProgramSpecResponse,
  TrainingMaxResponse,
  WeightUnit,
  WorkoutLiftResponse,
  WorkoutResponse,
} from '@lifting-logbook/types';
import { describePrescription, isLoggedFocusLift, setSpec, workoutOrder } from './focusWorkout';
import { dayGroupLetters } from './workoutLogger';
import type { GroupingLift, WorkoutDayEdits } from './workoutLogger';
import { buildLiftDetails, formatPlannedWeight, slotName } from './workoutPlan';
import type { PlannedSet, ProgressionPlan, WorkoutLiftDetail } from './workoutPlan';
import { plannedLiftName } from './liftNames';

/**
 * How long the workout pages wait for the custom-lift list before rendering
 * without it.
 *
 * A latency budget, not a failure bound — the api-client already carries
 * `AbortSignal.timeout(30_000)` for the latter, and 30s of blocked first paint
 * for an optional enrichment is not a useful outcome on the two pages a lifter
 * opens mid-session. Sized like `getGcpIdentityToken`'s bound: generous for a
 * single small authenticated GET, short enough to be invisible when it trips.
 */
export const CUSTOM_LIFTS_TIMEOUT_MS = 1500;

/**
 * The slice of a workout lift the timer needs.
 *
 * Structurally satisfied by `WorkoutLiftDetail` (`./workoutPlan`), which
 * `loadWorkoutPlan` builds for the detail page, and the logger builds the same way.
 */
export interface TimerPlanInput {
  lift: string;
  /** Training max in lbs — the storage unit; `unit` is display only. */
  tm: number;
  /**
   * The lift's activation movement, already narrowed from the spec's raw
   * `activation` column by `buildLiftDetails` (`activationExercise` runs exactly
   * once, there). `undefined` means the program names none.
   *
   * Required-but-nullable, deliberately, not optional. Optional would let the
   * pre-#984 shape — `{ lift, tm, activation, plannedSets }`, verbatim what both
   * pages built until this PR deleted them — satisfy this interface structurally:
   * excess-property checking fires only on a fresh object literal passed directly
   * as an argument, and every real call site passes a variable. The result would
   * be silent and total, since `activation` arrives `undefined` and
   * `buildTimerQueue` gates the phase on `activation !== undefined`, so every
   * activation phase would vanish with no error and no failing test.
   */
  activationMovement: string | undefined;
  plannedSets: PlannedSet[];
  /**
   * Set when the slot names a complex (#1495): the timer shows its name, not `complex:<id>`, and
   * times a complex with interval timing (#1556) by it.
   */
  complex?: { name: string; interval?: ComplexInterval };
  /** Set for a bodyweight-component lift (#1326): its sets show as added weight. */
  bodyweight?: NonNullable<WorkoutLiftDetail['bodyweight']>;
  /** The group the workout plans the lift in (#1744), which the timer runs round by round. */
  group?: string;
  /** How that group is timed (#2066): an interval group's rounds start every so many seconds. */
  groupTiming?: GroupTiming;
}

/**
 * Maps planned sets into the timer's own domain shape.
 *
 * This is the boundary that keeps `packages/core` free of any `apps/web` type:
 * the core queue builder takes `TimerLiftPlan`, and this is the only place that
 * knows how to produce one. Weights are formatted here rather than in the timer
 * because `spec` is display copy — the timer never does arithmetic on it.
 *
 * A lift with no planned sets is kept as an empty plan rather than dropped, so
 * the plan stays index-aligned with the page's own lift list — position is a
 * lift occurrence's identity (issue #980), and dropping an entry would shift
 * every later lift's `liftIndex`. It contributes no phases: `flattenSets` emits
 * nothing for `sets: []`, and the activation phase is opened from inside the
 * per-set loop, so an empty lift cannot queue a countdown either.
 *
 * Training role is resolved here, at the one mapping boundary into the timer's
 * shape, rather than being carried on {@link TimerPlanInput}.
 *
 * @param customLifts - The user's own lifts, so their classification is available
 *   alongside the built-in catalog's. Required rather than defaulted, for the same
 *   reason `resolveDuration`'s `classification` is: a default would let a call site
 *   added later opt out by omission, compiling clean while silently declassifying
 *   every custom lift. Pass `[]` where there is genuinely no list — a caller whose
 *   fetch failed still gets every built-in catalog lift classified.
 * @param focus - The day's focus work (#1060), or `null` for none. Its lifts join the
 *   plan in {@link workoutOrder}, so a planned lift's position here is its place in the
 *   day, not its place in `details`; the details page maps rows by the same order.
 *   Required for the same reason as `customLifts`: a caller that forgot it would
 *   silently time a workout without its focus work.
 */
export function toTimerLiftPlans(
  details: readonly TimerPlanInput[],
  unit: WeightUnit,
  customLifts: readonly ClassifiableLift[],
  focus: FocusDayPlanResponse | null,
): TimerLiftPlan[] {
  // Each lift is shown as the workout's pages show it (#1811), while `lift` stays the stored key
  // that per-lift overrides are saved under.
  const liftName = plannedLiftName(
    details,
    customLifts.flatMap(({ id, name }) => (id === undefined ? [] : [{ id, name }])),
  );
  const planned = details.map((detail): TimerLiftPlan => {
    const interval = detail.complex?.interval;
    return {
      lift: slotName(detail),
      name: slotName(detail, liftName),
      classification: liftClassificationFor(detail.lift, customLifts),
      tm: detail.tm > 0 ? `Training max: ${formatWeight(detail.tm, 'lbs', unit)}` : undefined,
      activation: detail.activationMovement,
      sets: detail.plannedSets.map((set) => ({
        type: set.type,
        setLabel: set.setLabel,
        spec: `${formatPlannedWeight(set, detail, unit)} × ${set.reps}`,
        // A planned rest-pause set (#1741): the queue times its mini-sets on its stage rests. A drop
        // set's drops follow with no rest, inside the set's one phase, so the queue needs none of them.
        ...(set.stagePlan?.setStyle === 'rest_pause' && {
          setStyle: set.stagePlan.setStyle,
          stages: set.stagePlan.stages.map((stage) => ({
            spec: `${formatPlannedWeight({ type: set.type, weight: stage.weight }, detail, unit)} × ${stage.reps ?? 'AMRAP'}`,
            ...(stage.restSeconds !== undefined && { restSeconds: stage.restSeconds }),
          })),
        }),
      })),
      // A timed complex's rounds run on its own work and rest, back to back with no "Get set",
      // ahead of the lifter's preset and overrides, as a focus block's do. The durations are the
      // whole slot's, so its warm-ups also go without "Get set", on the preset's set and rest.
      // Its rests between rounds move on by themselves, even when rest counts up.
      ...(interval !== undefined && {
        durations: { prep: 0, workSet: interval.workSeconds, restWork: interval.restSeconds },
        intervals: true,
      }),
      // A superset or circuit the workout plans (#1744): the queue runs its lifts round by round.
      ...(detail.group !== undefined && { group: detail.group }),
      // An interval group (#2066): a round starts every so many seconds, the rest of it rest.
      ...(detail.groupTiming?.kind === 'interval' && { groupInterval: detail.groupTiming.seconds }),
      // A work/rest lift or group (#2150) runs on its timing's work and rest, as a timed complex
      // does: no "Get set", and its rests move on by themselves, ahead of the lifter's presets.
      ...(detail.groupTiming?.kind === 'workrest' && {
        durations: { prep: 0, workSet: detail.groupTiming.workSeconds, restWork: detail.groupTiming.restSeconds },
        intervals: true,
        workRest: true,
      }),
    };
  });
  if (focus === null) return planned;
  return workoutOrder(
    details,
    focus.groups,
    focus.dayState,
  ).flatMap((entry): TimerLiftPlan[] => {
    if (entry.kind === 'planned') {
      const plan = planned[entry.liftIndex];
      return plan ? [plan] : [];
    }
    const { item, group } = entry;
    const text = describePrescription(item.prescription, unit, group.deload !== null);
    const { timer } = group.block;
    return [
      {
        lift: item.lift,
        name: liftName(item.lift),
        classification: liftClassificationFor(item.lift, customLifts),
        // Focus work runs on its focus block's own timer. A focus lift has no warm-ups,
        // so only the working-set fields are needed.
        durations: { prep: timer.prep, workSet: timer.set, restWork: timer.rest },
        // Labelled as the details page's focus rows label them, so `setIndexOf` finds them.
        sets: Array.from({ length: item.sets }, (_, k) => ({
          type: 'work' as const,
          setLabel: `Set ${k + 1}`,
          spec: setSpec(text, k + 1),
        })),
      },
    ];
  });
}

/**
 * What the timer groups a workout's lifts by (#1744): each lift of the workout response as
 * `dayGroupLetters` reads it, and `at`, where each one is in the timer's plan, which the day's
 * focus work can reorder. The page hands it to the timer, which reads the day's pairings kept on
 * the device (`useDayGroupedLifts`) and groups the plan by {@link withDayGroups}.
 */
export interface TimerGrouping {
  lifts: GroupingLift[];
  /** `at[i]` is the index in the timer's plan of the workout's lift `i`. */
  at: number[];
}

/**
 * The grouping for `toTimerLiftPlans(details, …, focus)`, where `details` are `workoutLifts`'
 * details in order, as `buildLiftDetails` gives them: the plan places them by the same
 * {@link workoutOrder}.
 */
export function timerGrouping(
  workoutLifts: readonly WorkoutLiftResponse[],
  focus: FocusDayPlanResponse | null,
): TimerGrouping {
  const lifts = workoutLifts.map(({ lift, occurrence, group, dayGroupId, replaces, replacesOccurrence, sets }) => ({
    lift,
    occurrence,
    group,
    dayGroupId,
    replaces,
    replacesOccurrence,
    sets: sets.map(({ setNum, setGroup }) => ({ setNum, setGroup })),
  }));
  if (focus === null) return { lifts, at: lifts.map((_, i) => i) };
  const at: number[] = [];
  workoutOrder(
    workoutLifts,
    focus.groups,
    focus.dayState,
  ).forEach((entry, index) => {
    if (entry.kind === 'planned') at[entry.liftIndex] = index;
  });
  return { lifts, at };
}

/**
 * Each lift's place in the timer's plan, by `liftOccurrenceKey`, so the logger can start the timer
 * at one of its sets (#2709). The logger lists the day's lifts without its complexes, so a lift's
 * place there is not its place here. A planned lift is placed as {@link timerGrouping} places it,
 * and a focus lift by its own name.
 */
export function timerPositions(
  workoutLifts: readonly WorkoutLiftResponse[],
  focus: FocusDayPlanResponse | null,
  { at }: TimerGrouping = timerGrouping(workoutLifts, focus),
): Record<string, number> {
  const positions: Record<string, number> = {};
  workoutLifts.forEach(({ lift, occurrence }, i) => {
    const index = at[i];
    if (index !== undefined) positions[liftOccurrenceKey(lift, occurrence)] = index;
  });
  if (focus === null) return positions;
  workoutOrder(workoutLifts, focus.groups, focus.dayState).forEach((entry, index) => {
    if (entry.kind === 'focus') positions[liftOccurrenceKey(entry.item.lift, undefined)] ??= index;
  });
  return positions;
}

/**
 * `plans` with each lift's `group` the one the logger's card shows it in (`dayGroupLetters`): a
 * group the workout plans, the letter its logged sets carry, or a pairing for this workout kept on
 * the device in `dayEdits`. So the timer runs a pairing round by round the moment it is made.
 */
export function withDayGroups(
  plans: readonly TimerLiftPlan[],
  grouping: TimerGrouping,
  dayEdits: WorkoutDayEdits,
): TimerLiftPlan[] {
  const letters = dayGroupLetters(grouping.lifts, dayEdits);
  const letterAt = new Map<number, string>();
  grouping.at.forEach((index, i) => {
    const letter = letters[i];
    if (letter !== undefined) letterAt.set(index, letter);
  });
  return plans.map((plan, index) => {
    const { group: _planned, ...rest } = plan;
    const letter = letterAt.get(index);
    return letter === undefined ? rest : { ...rest, group: letter };
  });
}

/**
 * `planned` with each bodyweight lift given the day's weigh-in, in lbs, so its sets show the load
 * added to the lifter's own weight. `null` is a day with no weigh-in.
 */
export function withBodyweights(
  planned: readonly WorkoutLiftDetail[],
  customLifts: readonly BodyweightFlaggedLift[],
  bodyWeight: number | null,
): WorkoutLiftDetail[] {
  return planned.map((d) => (isBodyweightLift(d.lift, customLifts) ? { ...d, bodyweight: { bodyWeight } } : d));
}

/** What {@link timerPlanForWorkout} plans a workout's timer from: the reads the logger makes. */
export interface TimerWorkoutReads {
  workout: Pick<WorkoutResponse, 'week' | 'offset' | 'lifts'>;
  specs: readonly LiftingProgramSpecResponse[];
  maxes: readonly Pick<TrainingMaxResponse, 'lift' | 'weight' | 'dateUpdated'>[];
  /** Index-aligned with `workout.lifts`, as `progressionPlans` gives them. */
  progressions: readonly (ProgressionPlan | undefined)[];
  complexes: readonly BarbellComplexResponse[];
  unit: WeightUnit;
  customLifts: readonly (ClassifiableLift & BodyweightFlaggedLift)[];
  /** The day's weigh-in in lbs, or null. */
  bodyWeight: number | null;
  focus: FocusDayPlanResponse | null;
}

/** A workout's timer: its lifts in order, and each lift's place there by `liftOccurrenceKey`. */
export interface TimerWorkoutPlan {
  lifts: TimerLiftPlan[];
  positions: Record<string, number>;
  /** How the plan's lifts are grouped, for the web's timer provider. */
  grouping: TimerGrouping;
}

/**
 * The timer's plan for a workout, as the web logger builds it (#3110): the planned lifts' details
 * with the day's weigh-in on bodyweight lifts, and the day's focus work in its place. A logged focus
 * lift comes back as an extra lift, which would take its focus entry's place; it is folded back out,
 * so the plan stays the same through a Log and a run anchored on it carries on.
 */
export function timerPlanForWorkout(reads: TimerWorkoutReads): TimerWorkoutPlan {
  const { workout, focus } = reads;
  // Index-aligned, so a lift folded out takes its progression with it.
  const kept = workout.lifts.map((lift) => !focus || !isLoggedFocusLift(lift, focus, workout.lifts));
  const lifts = workout.lifts.filter((_, i) => kept[i]);
  const progressions = reads.progressions.filter((_, i) => kept[i]);
  const details = buildLiftDetails({ ...workout, lifts }, reads.specs, reads.maxes, progressions, reads.complexes, reads.unit);
  const grouping = timerGrouping(lifts, focus);
  return {
    lifts: toTimerLiftPlans(withBodyweights(details, reads.customLifts, reads.bodyWeight), reads.unit, reads.customLifts, focus),
    positions: timerPositions(lifts, focus, grouping),
    grouping,
  };
}
