// What the focus setup page (`/programs/focus`, #1057) works out around its blocks, shared by the
// web page and the mobile app's Focus work screen (#3377): the program context it plans against,
// the target lists, and how an edit is described and versioned.

import { complexIdOf, withMacrocycleLength } from '@lifting-logbook/core';
import type {
  CustomLiftResponse,
  FocusArea,
  FocusBlock,
  FocusDayPlanResponse,
  FocusPeriod,
  FocusTarget,
  LiftingProgramSpecResponse,
  MacrocycleDashboardResponse,
  UpdateFocusBlockRequest,
} from '@lifting-logbook/types';
import { FOCUS_AREAS, STRENGTH_QUALITIES, isStrengthQuality } from '@lifting-logbook/types/values';
import type { FocusWeekWorkout } from './focusSetup';
import { sharedWork } from './focusWorkout';
import { buildWorkoutDays, workoutDateResolver } from './workoutPlan';

/** What a focus block can target, under a heading: muscle areas, then strength qualities. */
export interface FocusTargetGroup {
  heading: string;
  options: readonly (readonly [FocusTarget, string])[];
}

/** What a focus block can target, under two headings, leaving out `except`. */
export function focusTargetGroups(except?: FocusTarget, text?: (target: FocusTarget) => string): FocusTargetGroup[] {
  const options = (targets: readonly FocusTarget[]) =>
    targets.filter((target) => target !== except).map((target) => [target, text?.(target) ?? target] as const);
  return [
    { heading: 'Muscle areas', options: options(FOCUS_AREAS) },
    { heading: 'Strength qualities', options: options(STRENGTH_QUALITIES) },
  ];
}

/** A block's length as a card or lane names it: "Monthly", "Quarterly" or "For the macrocycle" (#2672). */
export function focusPeriodName(period: FocusPeriod): string {
  return { monthly: 'Monthly', quarterly: 'Quarterly', macrocycle: 'For the macrocycle' }[period];
}

/** The `data-area` value, or `area…` class suffix, a stylesheet colors a focus block by. */
export function focusAreaKey(area: FocusTarget): FocusArea | 'Quality' {
  return isStrengthQuality(area) ? 'Quality' : area;
}

/**
 * The version an edit was made against: the one the page showed when the edit was made, or
 * its own earlier save's answer when that is later, since versions only go up. None when the
 * API sent none (one from before #1287), so the save isn't checked.
 */
export function editVersion(shown: number | undefined, saved: number | undefined): number | undefined {
  const known = [shown, saved].filter((version): version is number => Number.isInteger(version));
  return known.length > 0 ? Math.max(...known) : undefined;
}

/**
 * What an edit did to a block's lifts, for its announcement; null when it added or removed none.
 * A new area replaces them all, which its own control already says.
 */
export function poolChange(before: FocusBlock, patch: UpdateFocusBlockRequest): string | null {
  if (!patch.pool || patch.area) return null;
  const had = before.pool.map((entry) => entry.lift);
  const has = patch.pool.map((entry) => entry.lift);
  const added = has.find((lift) => !had.includes(lift));
  if (added) return `Added ${added} to the ${before.area} pool.`;
  const removed = had.find((lift) => !has.includes(lift));
  return removed ? `Removed ${removed} from the ${before.area} pool.` : null;
}

/**
 * The lift whose settings an edit changed, for the block's saved confirmation (#2559); undefined
 * when it changed no lift's settings, or added or removed one, which `poolChange` announces.
 */
export function settingsChangedLift(before: FocusBlock, patch: UpdateFocusBlockRequest): string | undefined {
  if (!patch.pool || patch.area || patch.pool.length !== before.pool.length) return undefined;
  const pool = patch.pool;
  const changed = before.pool.find((entry, i) => entry.lift === pool[i]?.lift && JSON.stringify(entry) !== JSON.stringify(pool[i]));
  return changed?.lift;
}

/**
 * What a wave lift's preview works out with (#2582): `plate`, the increment its weights round to,
 * as the program's. `plateVaries` when the program's rows round to different increments: the API
 * rounds a day's focus weights to that day's first row's, so a workout can differ from the preview.
 */
export interface WaveIncrements {
  plate: number;
  plateVaries: boolean;
}

/** The program a focus page plans against: its lifts, the current macrocycle's workouts, and how a wave rounds. */
export interface FocusProgramContext {
  /** The program's lifts, by name; a complex row has no training max for a rule to follow, so it is left out. */
  programLifts: string[];
  /** Every workout of the current macrocycle; empty without one. */
  workouts: FocusWeekWorkout[];
  waveIncrements: WaveIncrements;
}

/**
 * The program context a focus page plans against, from the active program's spec rows, its
 * current macrocycle's dashboard (null without one), the lifter's custom lifts and their default
 * weight increment.
 */
export function focusProgramContext({
  program,
  programSpecs,
  dashboard,
  customLifts,
  defaultIncrement,
}: {
  program: string;
  programSpecs: LiftingProgramSpecResponse[];
  dashboard: MacrocycleDashboardResponse | null;
  customLifts: readonly Pick<CustomLiftResponse, 'id' | 'name'>[];
  defaultIncrement: number;
}): FocusProgramContext {
  // As the current macrocycle runs it, with any length chosen for it (#2675).
  const specs = withMacrocycleLength(programSpecs, dashboard?.lengthWeeks);
  // A spec row can name a custom lift by its uuid; focus pools and rules name lifts.
  const nameById = new Map(customLifts.map((lift) => [lift.id, lift.name] as const));
  // A complex row (#1495) is left out: it has no training max or progression for a rule to follow.
  const programLifts = [
    ...new Set(
      specs.filter((spec) => complexIdOf(spec.lift) === undefined).map((spec) => nameById.get(spec.lift) ?? spec.lift),
    ),
  ];

  let workouts: FocusWeekWorkout[] = [];
  if (dashboard) {
    const dateOf = workoutDateResolver(dashboard);
    // Guarded like the Macrocycle Dashboard's: an older API pod during a rolling deploy can
    // omit these fields, and the page degrades to "not done" rather than failing to render.
    // Display-only, so no data-level test distinguishes it (skewed-test rule, option c).
    const done = new Set([...(dashboard.completedWorkoutNums ?? []), ...(dashboard.skippedWorkoutNums ?? [])]);
    workouts = buildWorkoutDays(specs, dashboard.macrocycleStartDate, program).map((day) => ({
      workoutNum: day.workoutNum,
      week: day.week,
      date: dateOf(day),
      done: done.has(day.workoutNum),
    }));
  }

  return {
    programLifts,
    workouts,
    // A wave's weights round to the program's increment, as the API's plan does (#2582); the
    // API rounds to each day's first row's, and to the user's default for a program with none.
    waveIncrements: {
      plate: specs[0]?.increment ?? defaultIncrement,
      plateVaries: new Set(specs.map((row) => row.increment)).size > 1,
    },
  };
}

/** This week's plans' headline: how many workouts go over the daily focus guide. */
export function weekGuideLine(plans: readonly Pick<FocusDayPlanResponse, 'over'>[]): string {
  const overCount = plans.filter((plan) => plan.over).length;
  return overCount > 0 ? `${overCount} of ${plans.length} workouts over the guide` : 'Every workout fits the guide';
}

/**
 * Said under a block's overlap choice: which of this week's planned lifts train what the block
 * does, from the API's overlap check, or the per-lift line alone while this week's plans aren't known.
 */
export function overlapHint(area: FocusTarget, detected: readonly string[] | null): string {
  const rules = 'Per-lift rules below also apply.';
  if (!detected) return rules;
  const quality = isStrengthQuality(area);
  const shared = sharedWork(area);
  return (
    (detected.length > 0 ?
      `This week, ${detected.join(', ')} ${detected.length === 1 ? 'trains' : 'train'} ${quality ? 'muscles these lifts do' : shared}.`
    : quality ? 'No lift planned this week shares a primary mover with these lifts on the same day.'
    : `No lift planned this week has ${shared} as a primary mover.`) + ` ${rules}`
  );
}

/** This week's planned lifts that overlap a block's work, from the API's own overlap check. */
export function detectedOverlap(plans: readonly FocusDayPlanResponse[], blockId: string): string[] {
  return [
    ...new Set(
      plans.flatMap((plan) => plan.groups.filter((group) => group.block.id === blockId).flatMap((group) => group.overlap?.lifts ?? [])),
    ),
  ];
}
