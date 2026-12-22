import {
  LIFT_CATALOG,
  buildMuscleTargetResolver,
  focusPoolEntryFor,
  liftIdFor,
  suitsFocusTarget,
  type CatalogLift,
  type FocusMuscleResolver,
} from '@lifting-logbook/core';
import type { EquipmentItem, FocusPoolEntry, FocusTarget } from '@lifting-logbook/types';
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
