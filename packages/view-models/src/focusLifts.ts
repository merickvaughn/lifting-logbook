import {
  LIFT_CATALOG,
  buildMuscleTargetResolver,
  builtInLiftFor,
  defaultFocusPool,
  defaultPoolEntry,
  focusPoolEntryFor,
  liftIdFor,
  suitsFocusTarget,
  withStyleShape,
  type CatalogLift,
  type FocusMuscleResolver,
} from '@lifting-logbook/core';
import type { EquipmentItem, FocusBlock, FocusPoolEntry, FocusStyle, FocusTarget } from '@lifting-logbook/types';
import { isStrengthQuality } from '@lifting-logbook/types/values';
import { missingEquipmentText } from './equipmentSwaps';

/** The catalog's own muscles, for a screen that has no lifter's overrides to apply. */
const catalogMuscles = buildMuscleTargetResolver([]);

const catalogNames = new Set(LIFT_CATALOG.map((lift) => lift.name));

/** A lifter's own lift as either API shape gives it: archived ones are never offered. */
export interface OwnLift {
  name: string;
  archived?: boolean | undefined;
  archivedAt?: string | null | undefined;
}

export interface FocusLiftOptionsInput {
  /** Lifts already offered or chosen, left out of the list. */
  exclude: readonly string[];
  /** The lifter's saved equipment; undefined when there is no list, which counts as owning everything. */
  owned?: readonly EquipmentItem[] | undefined;
  /** The lifter's own lifts; archived ones are left out. */
  customLifts?: readonly OwnLift[] | undefined;
  /** The lifter's muscles for each lift, so a lift they changed sorts and tags as the planner judges it. */
  resolveMuscles?: FocusMuscleResolver | undefined;
}

/**
 * Every lift a focus block can take (#2702), as `[lift, label]` options: catalog lifts that suit
 * the block (core's `suitsFocusTarget`, the rule the planner flags by) first, tagged with its area
 * or quality, then every other catalog lift, then the lifter's own lifts. With a saved equipment
 * list, each catalog group lists the lifts it can do first, and each other lift says what it needs
 * (#2550); nothing is hidden. For a list that can use headings, use {@link focusLiftGroups}.
 */
export function focusLiftOptions(target: FocusTarget, input: FocusLiftOptionsInput): (readonly [string, string])[] {
  const { near, rest, own } = focusLiftLists(target, input);
  return [...near(` · ${target}`), ...rest, ...own.map((name) => [name, `${name} · your lift`] as const)];
}

/** One headed group of {@link focusLiftGroups}; its options are `[lift, label]`. */
export interface FocusLiftGroup {
  heading: string;
  options: (readonly [string, string])[];
}

/**
 * The lifts {@link focusLiftOptions} lists, in its order, under headings (#2724): the lifts that
 * suit the block, every other catalog lift, then the lifter's own. The headings say what the flat
 * list's tags say, so these labels carry only what a lift needs. Empty groups are left out.
 */
export function focusLiftGroups(target: FocusTarget, input: FocusLiftOptionsInput): FocusLiftGroup[] {
  const { near, rest, own } = focusLiftLists(target, input);
  const groups: FocusLiftGroup[] = [
    { heading: isStrengthQuality(target) ? `${target} lifts` : `Trains ${target}`, options: near('') },
    { heading: 'Other lifts', options: rest },
    { heading: 'Your lifts', options: own.map((name) => [name, name] as const) },
  ];
  return groups.filter((group) => group.options.length > 0);
}

/** The three lists both forms show; `near` takes the tag its labels carry. */
function focusLiftLists(
  target: FocusTarget,
  { exclude, owned, customLifts = [], resolveMuscles = catalogMuscles }: FocusLiftOptionsInput,
) {
  const left = new Set(exclude);
  // A pool can hold a catalog lift by its id or an alias (#2719), so catalog lifts are left out by id.
  const leftIds = new Set(exclude.map(liftIdFor));
  const available = LIFT_CATALOG.filter((lift) => !leftIds.has(lift.id));
  const suiting = new Set(available.filter((lift) => suitsFocusTarget(lift.name, target, resolveMuscles)));
  const doableFirst = (lifts: readonly CatalogLift[], tag: string) => {
    const options = lifts.map((lift) => ({
      lift: lift.name,
      label: lift.name + tag,
      needs: owned === undefined ? '' : missingEquipmentText(lift.name, owned),
    }));
    return [
      ...options.filter(({ needs }) => needs === '').map(({ lift, label }) => [lift, label] as const),
      ...options.filter(({ needs }) => needs !== '').map(({ lift, label, needs }) => [lift, `${label} · needs ${needs}`] as const),
    ];
  };
  const own = [...new Set(customLifts.filter((lift) => !lift.archived && !lift.archivedAt).map((lift) => lift.name))]
    .filter((name) => !left.has(name) && !catalogNames.has(name))
    .sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' }));
  return {
    near: (tag: string) => doableFirst([...suiting], tag),
    rest: doableFirst(available.filter((lift) => !suiting.has(lift)), ''),
    own,
  };
}

/**
 * Said beside a lift that doesn't suit its block (#2702): "Bench Press doesn’t train Biceps", or
 * for a strength quality "Cable Curl isn’t one of the Power lifts". The lift is kept; this says why
 * it may not do what the block is for.
 */
export function offTargetText(lift: string, target: FocusTarget): string {
  return isStrengthQuality(target) ? `${lift} isn’t one of the ${target} lifts` : `${lift} doesn’t train ${target}`;
}

/**
 * True when `lift` doesn't suit `target`, by the lifter's muscles where given; false for a lift
 * whose muscles aren't known. The workout's flag comes from the planner, by the same rule.
 */
export function liftOffTarget(lift: string, target: FocusTarget, resolveMuscles: FocusMuscleResolver = catalogMuscles): boolean {
  return !suitsFocusTarget(lift, target, resolveMuscles);
}

/** Said under a lift picked from outside the pool (#2702): it is planned today, but not tracked. */
export function outsidePoolText(lift: string): string {
  return `${lift} isn’t in this block’s lift pool, so the block won’t progress it or count it in its summary`;
}

/**
 * The pool after a substitute moves off `previous` (#2702): a stand-in that choosing a substitute
 * from outside the pool added, still as it was added and now used by no lift, is dropped, so trying
 * substitutes doesn't fill the pool with lifts that are never planned.
 */
export function dropUnusedStandIns(pool: readonly FocusPoolEntry[], previous: readonly (string | undefined)[], target: FocusTarget): FocusPoolEntry[] {
  const unused = (lift: string) => {
    const entry = pool.find((other) => other.lift === lift);
    if (entry === undefined || pool.some((other) => other.ruleInstead === lift || other.swapTo === lift)) return false;
    const added: FocusPoolEntry = { ...focusPoolEntryFor(lift, target), include: 'swap' };
    const keys = new Set([...Object.keys(entry), ...Object.keys(added)]) as Set<keyof FocusPoolEntry>;
    return [...keys].every((key) => entry[key] === added[key]);
  };
  const dropped = new Set(previous.filter((lift): lift is string => Boolean(lift) && unused(lift as string)));
  return dropped.size === 0 ? [...pool] : pool.filter((entry) => !dropped.has(entry.lift));
}

// The pool editor's rules, shared by the web's pool row and the phone's (#3376), so the two can't
// save different pools for the same choice.

/**
 * "Side Delts, Traps (secondary)": the catalog's muscles for a lift, secondary ones marked in words
 * (a "2°" mark wasn't understood, #3517); '' for a lift not in it.
 */
export function focusLiftMuscleTags(lift: string): string {
  const entry = builtInLiftFor(lift);
  if (!entry) return '';
  return [...entry.muscles.primary, ...entry.muscles.secondary.map((muscle) => `${muscle} (secondary)`)].join(', ');
}

/**
 * "Lateral Raise, Face Pull, and Shrug", as the web's `Intl.ListFormat('en')` joins them; written
 * out because the phone's JavaScript engine has no `Intl.ListFormat`.
 */
export function liftList(lifts: readonly string[]): string {
  if (lifts.length <= 2) return lifts.join(' and ');
  return `${lifts.slice(0, -1).join(', ')}, and ${lifts[lifts.length - 1]}`;
}

/**
 * `entry` running `style`, or its block's progression for `''` (#2540). A style sets the lift's
 * sets and rep range to its own, as the API does. Leaving one puts back the sets and rep range a
 * lift added to this block starts with, not the style's, which suit none of the block's
 * progressions. It leaves the key out: an API from before #2540 rejects a field it doesn't know.
 */
export function withFocusStyle(block: Pick<FocusBlock, 'area'>, entry: FocusPoolEntry, style: FocusStyle | ''): FocusPoolEntry {
  const next = { ...entry };
  delete next.style;
  if (style !== '') return withStyleShape({ ...next, style });
  if (entry.style === undefined) return next;
  const { sets, repsLow, repsHigh } =
    defaultFocusPool(block.area).find((fresh) => fresh.lift === entry.lift) ?? defaultPoolEntry(entry.lift);
  return { ...next, sets, repsLow, repsHigh };
}

/**
 * The pool lifts `lift` stands in for (#2725): those that sit out for a planned lift and do it
 * instead, and, when the block swaps on overlap, those that swap to it.
 */
export function focusStandsInFor(block: Pick<FocusBlock, 'pool' | 'overlap'>, lift: string): string[] {
  return block.pool
    .filter(
      (other) =>
        (other.include === 'rule' && other.ruleLift !== '' && other.ruleInstead === lift) ||
        (block.overlap === 'swap' && other.swapTo === lift),
    )
    .map((other) => other.lift);
}

/**
 * `entry` sitting out on days `ruleLift` is planned, or, for `''`, never: that drops its
 * substitute too, leaving the key out, since an API from before #2539 rejects a field it doesn't know.
 */
export function withSitOut(entry: FocusPoolEntry, ruleLift: string): FocusPoolEntry {
  if (ruleLift) return { ...entry, include: 'rule', ruleLift };
  const next: FocusPoolEntry = { ...entry, include: 'auto', ruleLift: '' };
  delete next.ruleInstead;
  return next;
}

/** `entry` doing `instead` on the days it sits out, or nothing for `''`, which leaves the key out (#2539). */
export function withSubstitute(entry: FocusPoolEntry, instead: string): FocusPoolEntry {
  const next = { ...entry };
  delete next.ruleInstead;
  return instead ? { ...next, ruleInstead: instead } : next;
}

/** Said under a wave's weeks when the program's rows round to different increments. */
export const WAVE_PLATE_NOTE =
  'Your program’s lifts don’t all round to the same weight step. A workout rounds these weights to the step of its first lift, so a day’s weights can differ a little from these.';

/**
 * What a pool row says about the lifts it stands in for (#2725): a stand-in names them, or says it
 * stands in for none yet; a lift planned on its own says so only when it also stands in. Null when
 * there is nothing to say.
 */
export function focusStandInNote(entry: Pick<FocusPoolEntry, 'include'>, standsInFor: readonly string[]): string | null {
  if (entry.include === 'swap') {
    return standsInFor.length > 0 ?
        `Stands in for ${liftList(standsInFor)}.`
      : 'Stands in for no lift yet: choose it as another lift’s “Instead, do” or overlap swap, or set Include to Follows selection.';
  }
  return standsInFor.length > 0 ? `Also stands in for ${liftList(standsInFor)}.` : null;
}

/** Said on a lift added on this visit, whose prescription is the block's starting one (#2725). */
export function focusStartingValuesNote(lift: string): string {
  return `These are starting values, the same for every lift added to this block: change them below to suit ${lift}.`;
}

/**
 * Whether a lift chosen as a substitute or overlap swap is outside the pool, so `changePoolLift`
 * adds it as "Only in its place" (#2702).
 */
export function joinsPool(pool: readonly FocusPoolEntry[], lift: string): boolean {
  return lift !== '' && !pool.some((other) => other.lift === lift);
}

/**
 * The pool after the lift at `index` becomes `next`. A substitute or overlap swap `chosen` from
 * outside the pool joins it as "Only in its place" (#2702), so it has sets and reps and is done only
 * as the stand-in; a stand-in the old choice added, now used by no lift, is dropped.
 */
export function changePoolLift(
  block: Pick<FocusBlock, 'pool' | 'area'>,
  index: number,
  next: FocusPoolEntry,
  chosen?: string,
): FocusPoolEntry[] {
  const before = block.pool[index];
  const added =
    chosen && joinsPool(block.pool, chosen) ?
      [{ ...focusPoolEntryFor(chosen, block.area), include: 'swap' as const }]
    : [];
  const pool = [...block.pool.map((other, i) => (i === index ? next : other)), ...added];
  return dropUnusedStandIns(pool, [before?.ruleInstead, before?.swapTo], block.area);
}

/**
 * The pool without the lift at `index`: a lift that swapped to it keeps itself instead, and a lift
 * that did it in its place goes back to skipping.
 */
export function removePoolLift(pool: readonly FocusPoolEntry[], index: number): FocusPoolEntry[] {
  const removed = pool[index]?.lift;
  return pool
    .filter((_, i) => i !== index)
    .map((other) => {
      const { ruleInstead, ...rest } = other;
      const kept = ruleInstead === removed ? rest : other;
      return kept.swapTo === removed ? { ...kept, swapTo: '' } : kept;
    });
}
