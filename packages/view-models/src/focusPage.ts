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
import { shortDate, type FocusWeekWorkout } from './focusSetup';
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

/** A block setting a focus edit can change. */
type FocusBlockField = Exclude<keyof UpdateFocusBlockRequest, 'version'>;

/**
 * A change the focus page or screen saved in the background, kept until the API answers, so a
 * failed save can say what didn't save (#3411).
 */
export type FocusChange =
  | { kind: 'edit'; blockId: string; area: FocusTarget; fields: readonly FocusBlockField[] }
  | { kind: 'priority'; blockId: string; area: FocusTarget }
  | { kind: 'remove'; blockId: string; area: FocusTarget }
  | { kind: 'add'; area: FocusTarget }
  | { kind: 'guide' };

/** A change whose save failed; `stale` when the API refused it because its block changed meanwhile. */
export interface FailedFocusChange {
  change: FocusChange;
  stale: boolean;
}

/** What each block setting is called in a failed save's message. */
const SETTING_NAMES: Readonly<Record<FocusBlockField, string>> = {
  area: 'area',
  period: 'period',
  align: 'start',
  start: 'start date',
  selection: 'selection',
  overlap: 'overlap rule',
  deload: 'deload choice',
  progression: 'progression',
  timer: 'timer',
  onEnd: 'end choice',
  nextArea: 'next area',
  pool: 'lifts',
};

/** The edit a patch makes to `block`, named by the fields the lifter changed. */
export function focusEditChange(block: Pick<FocusBlock, 'id' | 'area'>, patch: UpdateFocusBlockRequest): FocusChange {
  // A new area brings new lifts and settings with it, which its own control already says.
  const fields =
    patch.area ? (['area'] as const) : (Object.keys(patch) as (keyof UpdateFocusBlockRequest)[]).filter(
      (field): field is FocusBlockField => field !== 'version',
    );
  return { kind: 'edit', blockId: block.id, area: block.area, fields };
}

/** "a", "a and b", "a, b and c". */
function listed(items: readonly string[]): string {
  return items.length <= 1 ? (items[0] ?? '') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

/** What each change says, in the order made; one block's edits read as one change to its settings. */
function changePhrases(changes: readonly FocusChange[]): string[] {
  // Keyed so repeats merge; a Map keeps the order each was first made.
  const said = new Map<string, string | { area: string; fields: Set<string> }>();
  for (const change of changes) {
    switch (change.kind) {
      case 'edit': {
        const key = `edit:${change.blockId}`;
        const edit = said.get(key);
        const fields = typeof edit === 'object' ? edit.fields : new Set<string>();
        if (typeof edit !== 'object') said.set(key, { area: change.area, fields });
        for (const field of change.fields) fields.add(SETTING_NAMES[field]);
        break;
      }
      case 'priority':
        said.set(`priority:${change.blockId}`, `your change to the ${change.area} block’s priority`);
        break;
      case 'remove':
        said.set(`remove:${change.blockId}`, `removing the ${change.area} block`);
        break;
      case 'add':
        said.set(`add:${change.area}`, `adding a ${change.area} block`);
        break;
      case 'guide':
        said.set('guide', 'your change to the daily focus guide');
        break;
    }
  }
  return [...said.values()].map((phrase) =>
    typeof phrase === 'string' ? phrase : `your change to the ${phrase.area} block’s ${listed([...phrase.fields])}`,
  );
}

/**
 * The message when saves failed (#3411): it names each block's area and the settings that didn't
 * save, says why a save was refused when its block changed meanwhile, and says a block no longer
 * exists when the re-read after the failure no longer lists it. `blockIds` is that re-read's
 * blocks; `removed` is the blocks this page or screen removed since its last re-read, whose failed
 * changes go unsaid, since the lifter removed the block. `where` is "page" on the web and "screen"
 * on the phone. Null when nothing is left to say.
 */
export function focusSaveFailureMessage(
  failed: readonly FailedFocusChange[],
  blockIds: ReadonlySet<string>,
  removed: ReadonlySet<string>,
  where: 'page' | 'screen',
): string | null {
  if (failed.length === 0) return `A change didn’t save, so the ${where} now shows what was saved.`;
  const goneAreas = new Map<string, string>();
  const kept = failed.filter(({ change }) => {
    if (!('blockId' in change)) return true;
    if (removed.has(change.blockId)) return false;
    if (blockIds.has(change.blockId)) return true;
    // A removal whose block is gone did what it was for.
    if (change.kind !== 'remove') goneAreas.set(change.blockId, change.area);
    return false;
  });
  const sentences = [...goneAreas.values()].map((area) => `The ${area} block no longer exists.`);
  const failedOnly = changePhrases(kept.filter(({ stale }) => !stale).map(({ change }) => change));
  if (failedOnly.length > 0) {
    const what = listed(failedOnly);
    sentences.push(`${what.charAt(0).toUpperCase()}${what.slice(1)} didn’t save, so the ${where} now shows what was saved.`);
  }
  const refused = changePhrases(kept.filter(({ stale }) => stale).map(({ change }) => change));
  if (refused.length > 0) {
    sentences.push(
      `A focus block changed after this ${where} loaded it, so ${listed(refused)} didn’t save. The ${where} now shows the block as saved, so you can make the change again.`,
    );
  }
  return sentences.length > 0 ? sentences.join(' ') : null;
}

/**
 * The saves that failed since the focus page's or screen's last re-read of its blocks, and the
 * blocks it removed meanwhile, so the message after that re-read can say what didn't save (#3411).
 */
export class FocusSaveFailures {
  private failed: FailedFocusChange[] = [];
  private removed = new Set<string>();

  /** A save that failed; `stale` when the API refused it because its block changed meanwhile. */
  record(change: FocusChange, stale: boolean): void {
    this.failed.push({ change, stale });
  }

  /** A block this page or screen removed. */
  removedBlock(id: string): void {
    this.removed.add(id);
  }

  /** The message for the saves that failed, given the blocks re-read since; null when none did. */
  message(blockIds: ReadonlySet<string>, where: 'page' | 'screen'): string | null {
    return this.failed.length > 0 ? focusSaveFailureMessage(this.failed, blockIds, this.removed, where) : null;
  }

  /** Forgets both, once the blocks are re-read. */
  clear(): void {
    this.failed = [];
    this.removed = new Set();
  }
}

/** The workouts of a week as a key that stays the same while their numbers and dates do (#3446). */
export function focusWeekKey(week: readonly Pick<FocusWeekWorkout, 'workoutNum' | 'date'>[]): string {
  return week.map((workout) => `${workout.workoutNum}@${workout.date}`).join(',');
}

/** The workouts `focusWeekKey` made the key from, each with the date its preview plans for. */
export function focusWeekDays(key: string): { workoutNum: number; date: string }[] {
  return key ?
      key.split(',').map((day) => {
        const [num = '', date = ''] = day.split('@');
        return { workoutNum: Number(num), date };
      })
    : [];
}

/** One workout of the This week list (#3516). */
export interface FocusWeekRow {
  workoutNum: number;
  /** "Mon, Oct 26", or "Workout 4" when its date isn't known. */
  day: string;
  lifts: string[];
  /** "4 sets · 8 min", with " · over the guide" when over it. */
  totals: string;
  over: boolean;
  /** Why the day's sets are fewer than its lifts' own, or null when they aren't. */
  why: string | null;
}

/**
 * This week's focus work, a row per workout in date order (#3516): a workout moved to another day
 * keeps its number, so the plans' order isn't the days'. A row says why when its sets are fewer
 * than its lifts' own: an overlap's Reduce, a deload week, or lifts trimmed for the guide.
 */
export function focusWeekRows(plans: readonly FocusDayPlanResponse[], workouts: readonly FocusWeekWorkout[]): FocusWeekRow[] {
  const dateOf = new Map(workouts.map((workout) => [workout.workoutNum, workout.date] as const));
  const sorted = [...plans].sort((a, b) => {
    const [da, db] = [dateOf.get(a.workoutNum), dateOf.get(b.workoutNum)];
    if (da !== db) return da === undefined ? 1 : db === undefined ? -1 : da < db ? -1 : 1;
    return a.workoutNum - b.workoutNum;
  });
  return sorted.map((plan) => {
    const date = dateOf.get(plan.workoutNum);
    const reasons: string[] = [];
    for (const group of plan.groups) {
      if (group.overlap && group.items.some((item) => item.reducedFrom !== undefined)) {
        const who = isStrengthQuality(group.block.area) ? ['Planned work'] : group.overlap.lifts;
        reasons.push(`Reduced: ${who.join(' & ')} ${who.length > 1 ? 'train' : 'trains'} ${sharedWork(group.block.area)}`);
      }
      if (group.items.some((item) => item.deloadFrom !== undefined)) reasons.push(`Deload week: ${group.block.area} sets halved`);
      if (group.trimmed.length > 0) reasons.push(`Trimmed: ${listed(group.trimmed)}`);
    }
    return {
      workoutNum: plan.workoutNum,
      day: date ? shortDate(date) : `Workout ${plan.workoutNum}`,
      lifts: plan.groups.flatMap((group) => group.items.map((item) => item.lift)),
      totals: `${plan.sets} sets · ${Math.round(plan.seconds / 60)} min${plan.over ? ' · over the guide' : ''}`,
      over: plan.over,
      why: reasons.length > 0 ? [...new Set(reasons)].join('. ') : null,
    };
  });
}
