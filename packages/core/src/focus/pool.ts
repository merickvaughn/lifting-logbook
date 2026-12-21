import type { EquipmentItem, FocusArea, FocusBlock, FocusPoolEntry, FocusTarget, StrengthQuality } from '@lifting-logbook/types';
import { FOCUS_AREA_MUSCLES, isStrengthQuality } from '@lifting-logbook/types/values';
import { builtInLiftFor } from '../catalog/builtInLift';
import { isLiftDoable } from '../catalog/equipment';
import { LIFT_CATALOG, type CatalogLift } from '../catalog/lifts';

/** How many lifts a new focus block's pool starts with. */
export const DEFAULT_FOCUS_POOL_SIZE = 3;

/** A pool entry with the prototype's starting prescription; the user edits it from there. */
export function defaultPoolEntry(lift: string): FocusPoolEntry {
  return {
    lift,
    include: 'auto',
    ruleLift: '',
    swapTo: '',
    sets: 3,
    repsLow: 10,
    repsHigh: 12,
    weight: 25,
    trainingMax: 40,
    percent: 65,
    rpe: 8,
  };
}

/**
 * The pool a new focus block for `target` starts with. Also the pool an auto-roll successor gets,
 * since a new target needs new lifts (`expandRollovers`' `poolFor`).
 *
 * Only lifts `owned` can do are picked (#2289), so a pool can hold fewer than
 * {@link DEFAULT_FOCUS_POOL_SIZE} lifts, or none. `owned` undefined means the lifter hasn't saved a
 * list, which counts as owning everything.
 */
export function defaultFocusPool(target: FocusTarget, owned?: readonly EquipmentItem[]): FocusPoolEntry[] {
  const doable = (lift: CatalogLift) => isLiftDoable(lift.name, owned);
  return isStrengthQuality(target) ? qualityPool(target, doable) : areaPool(target, doable);
}

/** True when a block going from one target to another keeps how it uses its pool. */
export function keepsFocusMode(from: FocusTarget, to: FocusTarget): boolean {
  return from === to || !(isStrengthQuality(from) || isStrengthQuality(to));
}

/**
 * How a block uses `pool` once it targets `target`. The same target, or one area for another,
 * keeps `current`'s choices. Moving to or from a quality takes the new target's own, since they
 * follow from its lifts: a quality's are often compounds, so it rotates through them rather than
 * adding every one to every workout, and they progress by hand when one is `manual` (a hold, a
 * carry, a jump), which no rep range describes.
 */
export function focusModeFor(
  target: FocusTarget,
  pool: readonly FocusPoolEntry[],
  current?: Pick<FocusBlock, 'area' | 'selection' | 'progression'>,
): Pick<FocusBlock, 'selection' | 'progression'> {
  if (current && keepsFocusMode(current.area, target)) {
    return { selection: current.selection, progression: current.progression };
  }
  if (!isStrengthQuality(target)) return { selection: 'rules', progression: 'double' };
  const byHand = pool.some(
    (entry) => LIFT_CATALOG.find((lift) => lift.name === entry.lift)?.progression.type === 'manual',
  );
  return { selection: 'rotate', progression: byHand ? 'manual' : 'double' };
}

/**
 * What changes with a block's target: its pool, of the lifts `owned` can do, and how the block uses
 * it ({@link focusModeFor}).
 */
export function focusSettingsFor(
  target: FocusTarget,
  current?: Pick<FocusBlock, 'area' | 'selection' | 'progression'>,
  owned?: readonly EquipmentItem[],
): Pick<FocusBlock, 'selection' | 'progression' | 'pool'> {
  const pool = defaultFocusPool(target, owned);
  return { ...focusModeFor(target, pool, current), pool };
}

/** The reps a quality's lifts start at (#2306), where they differ from {@link defaultPoolEntry}'s. */
const QUALITY_REPS: Readonly<Partial<Record<StrengthQuality, readonly [low: number, high: number]>>> = {
  'Maximal strength': [3, 5],
  Power: [3, 5],
  'Eccentric strength': [5, 8],
  'Strength endurance': [15, 20],
};

/**
 * Lifts done against body weight that progress by reps, so `progression` doesn't tell. They aren't
 * `isBodyweightComponent` either, since the hands or the bar carry only part of body weight.
 */
const UNLOADED_LIFTS: readonly string[] = ['push-up', 'inverted-row'];

/** The qualities whose `manual` lifts are holds and carries: one rep each, on the block's timer. */
const HELD_QUALITIES: readonly StrengthQuality[] = ['Isometric strength', 'Grip'];

/**
 * A quality's lifts (#2306): those it is the main quality of first, then catalog order, taking one
 * per movement pattern while there are enough, so Maximal strength isn't two squats. Compounds and
 * `manual` lifts count, unlike in an area's pool, since they are most of what trains a quality.
 *
 * Each lift sits out a workout that already plans it, through the pool's own "only when a lift
 * isn't planned" rule, which the lifter sees and can change.
 */
function qualityPool(quality: StrengthQuality, doable: (lift: CatalogLift) => boolean): FocusPoolEntry[] {
  const isMain = (lift: CatalogLift) => lift.qualities[0] === quality;
  // The sort is stable, so lifts that tie keep catalog order.
  const tagged = LIFT_CATALOG.filter((lift) => lift.qualities.includes(quality) && doable(lift)).sort(
    (a, b) => Number(isMain(b)) - Number(isMain(a)),
  );
  const patternsOf = (lift: CatalogLift) => [...lift.movementProfile.patterns].sort().join('+');
  const varied: CatalogLift[] = [];
  for (const lift of tagged) {
    const patterns = patternsOf(lift);
    if (patterns === '' || !varied.some((other) => patternsOf(other) === patterns)) varied.push(lift);
  }
  return [...varied, ...tagged.filter((lift) => !varied.includes(lift))]
    .slice(0, DEFAULT_FOCUS_POOL_SIZE)
    .map((lift) => ({ ...focusPoolEntryFor(lift.name, quality), include: 'rule', ruleLift: lift.name }));
}

/**
 * A new pool entry for `lift` in a block for `target`: {@link defaultPoolEntry}, with a strength
 * quality's starting reps (#2306), and no starting weight for a hold, a carry or a bodyweight
 * catalog lift, where one would be made up. Used for a quality's own pool and for any lift a lifter
 * adds or picks (#2702), so a lift chosen for a Maximal strength block starts at 3–5 reps.
 */
export function focusPoolEntryFor(lift: string, target: FocusTarget): FocusPoolEntry {
  const entry = defaultPoolEntry(lift);
  const catalog = builtInLiftFor(lift);
  const byHand = catalog?.progression.type === 'manual';
  const [repsLow, repsHigh] = !isStrengthQuality(target)
    ? [entry.repsLow, entry.repsHigh]
    : byHand && HELD_QUALITIES.includes(target)
      ? [1, 1]
      : (QUALITY_REPS[target] ?? [entry.repsLow, entry.repsHigh]);
  const unloaded = byHand || (catalog !== undefined && UNLOADED_LIFTS.includes(catalog.id));
  return { ...entry, repsLow, repsHigh, ...(unloaded && { weight: 0 }) };
}

/**
 * An area's lifts: the catalog accessories that train the area most specifically (#2336). A lift
 * with fewer primary muscles outside the area comes first; between two with as many, one that
 * lists the area first; then catalog order.
 *
 * Timed (`manual`-progression) lifts are skipped: a pool entry's sets-and-reps-at-a-weight
 * prescription can't describe a hang or a carry. Forearms' first catalog accessories are all
 * timed (#2273).
 */
function areaPool(area: FocusArea, doable: (lift: CatalogLift) => boolean): FocusPoolEntry[] {
  const groups: readonly string[] = FOCUS_AREA_MUSCLES[area];
  const trainsArea = (muscle: string) => groups.includes(muscle);
  return LIFT_CATALOG.filter(
    (lift) =>
      lift.classification === 'accessory' &&
      lift.progression.type !== 'manual' &&
      lift.muscles.primary.some(trainsArea) &&
      doable(lift),
  )
    .map((lift) => ({
      lift,
      others: lift.muscles.primary.filter((muscle) => !trainsArea(muscle)).length,
      // 0 when the lift lists the area first, so those sort ahead.
      listedLater: lift.muscles.primary.slice(0, 1).some(trainsArea) ? 0 : 1,
    }))
    // The sort is stable, so lifts that tie keep catalog order.
    .sort((a, b) => a.others - b.others || a.listedLater - b.listedLater)
    .slice(0, DEFAULT_FOCUS_POOL_SIZE)
    .map(({ lift }) => defaultPoolEntry(lift.name));
}
