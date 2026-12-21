import { LIFT_CATALOG, buildMuscleTargetResolver, suitsFocusTarget, type CatalogLift } from '@lifting-logbook/core';
import type { EquipmentItem, FocusTarget } from '@lifting-logbook/types';
import { FOCUS_AREA_MUSCLES, isStrengthQuality } from '@lifting-logbook/types/values';
import { missingEquipmentText } from './equipmentSwaps';

/** The catalog's own muscles, for a screen that has no lifter's overrides to apply. */
const catalogMuscles = buildMuscleTargetResolver([]);

/** True when a catalog lift trains `target`'s area, or is tagged with its strength quality. */
function suits(lift: CatalogLift, target: FocusTarget): boolean {
  if (isStrengthQuality(target)) return lift.qualities.includes(target);
  const groups: readonly string[] = FOCUS_AREA_MUSCLES[target];
  return lift.muscles.primary.some((muscle) => groups.includes(muscle));
}

export interface FocusLiftOptionsInput {
  /** Lifts already offered or chosen, left out of the list. */
  exclude: readonly string[];
  /** The lifter's saved equipment; undefined when there is no list, which counts as owning everything. */
  owned?: readonly EquipmentItem[] | undefined;
  /** The lifter's own lifts, by name. */
  customLifts?: readonly string[] | undefined;
}

/**
 * Every lift a focus block can take (#2702), as `[lift, label]` options: catalog lifts that train
 * the block's area or are tagged with its strength quality first, tagged with it, then every other
 * catalog lift, then the lifter's own lifts. With a saved equipment list, each catalog group lists
 * the lifts it can do first, and each other lift says what it needs (#2550); nothing is hidden.
 */
export function focusLiftOptions(target: FocusTarget, { exclude, owned, customLifts = [] }: FocusLiftOptionsInput): (readonly [string, string])[] {
  const left = new Set(exclude);
  const available = LIFT_CATALOG.filter((lift) => !left.has(lift.name));
  const near = available.filter((lift) => suits(lift, target));
  const rest = available.filter((lift) => !near.includes(lift));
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
  const catalogNames = new Set(LIFT_CATALOG.map((lift) => lift.name));
  const own = [...new Set(customLifts)]
    .filter((name) => !left.has(name) && !catalogNames.has(name))
    .sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' }))
    .map((name) => [name, `${name} · your lift`] as const);
  return [...doableFirst(near, ` · ${target}`), ...doableFirst(rest, ''), ...own];
}

/**
 * Said beside a lift that doesn't suit its block (#2702): "Bench Press doesn’t train Biceps", or
 * for a strength quality "Cable Curl isn’t one of the Power lifts". The lift is kept; this says why
 * it may not do what the block is for.
 */
export function offTargetText(lift: string, target: FocusTarget): string {
  return isStrengthQuality(target) ? `${lift} isn’t one of the ${target} lifts` : `${lift} doesn’t train ${target}`;
}

/** True when the catalog says `lift` doesn't suit `target`; false for a lift it doesn't know. */
export function catalogOffTarget(lift: string, target: FocusTarget): boolean {
  return !suitsFocusTarget(lift, target, catalogMuscles);
}
