import type { EquipmentItem } from '@lifting-logbook/types';
import { EQUIPMENT_IMPLIES } from '@lifting-logbook/types/values';
import { builtInLiftFor } from './builtInLift';
import { CatalogLift, LIFT_CATALOG } from './lifts';

/** `owned` plus every item an owned item stands in for (an adjustable bench is a flat bench). */
function withImplied(owned: readonly EquipmentItem[]): Set<EquipmentItem> {
  const have = new Set(owned);
  for (const item of owned) for (const implied of EQUIPMENT_IMPLIES[item] ?? []) have.add(implied);
  return have;
}

function canDo(lift: CatalogLift, have: ReadonlySet<EquipmentItem>): boolean {
  return lift.equipment.some((setup) => setup.every((item) => have.has(item)));
}

/**
 * Whether a lifter who owns `owned` can do `lift` (#2286): they own every item in at least one of
 * its catalog setups. `owned` undefined means the lifter hasn't saved a list, which counts as
 * owning everything. A name that isn't a catalog lift (a custom lift, a complex) has no setups on
 * record, so it counts as doable.
 */
export function isLiftDoable(lift: string, owned: readonly EquipmentItem[] | undefined): boolean {
  if (owned === undefined) return true;
  const entry = builtInLiftFor(lift);
  return entry === undefined || canDo(entry, withImplied(owned));
}

/**
 * What a lifter who owns `owned` lacks for `lift` (#2288): for each of its setups that is fewest
 * items short, the missing ones. Empty when they can do the lift.
 */
export function missingEquipment(lift: string, owned: readonly EquipmentItem[]): EquipmentItem[][] {
  const entry = builtInLiftFor(lift);
  if (entry === undefined) return [];
  const have = withImplied(owned);
  const missing = entry.equipment.map((setup) => setup.filter((item) => !have.has(item)));
  const fewest = Math.min(...missing.map((items) => items.length));
  return fewest === 0 ? [] : missing.filter((items) => items.length === fewest);
}

function shared<T>(a: readonly T[], b: readonly T[]): number {
  return a.filter((x) => b.includes(x)).length;
}

/**
 * Catalog lifts a lifter who owns `owned` could do in place of `lift` (#2286): every doable lift
 * other than `lift` that shares a primary muscle with it. They are ordered by the movement-pattern
 * tags they share with `lift`, then by how much their primary muscles overlap (shared over the
 * two lists' union), then lifts of `lift`'s own role first, then catalog order. Empty for a name
 * that isn't a catalog lift.
 */
export function suggestSwaps(lift: string, owned: readonly EquipmentItem[] | undefined): CatalogLift[] {
  const original = builtInLiftFor(lift);
  if (original === undefined) return [];
  const have = owned === undefined ? undefined : withImplied(owned);
  const primary = original.muscles.primary;
  const scored = LIFT_CATALOG.flatMap((candidate, order) => {
    if (candidate.id === original.id || (have !== undefined && !canDo(candidate, have))) return [];
    const muscles = shared(candidate.muscles.primary, primary);
    if (muscles === 0) return [];
    const union = new Set([...candidate.muscles.primary, ...primary]).size;
    return [{
      candidate,
      order,
      patterns: shared(candidate.movementProfile.patterns, original.movementProfile.patterns),
      overlap: muscles / union,
      sameRole: candidate.classification === original.classification ? 1 : 0,
    }];
  });
  return scored
    .sort((a, b) => b.patterns - a.patterns || b.overlap - a.overlap || b.sameRole - a.sameRole || a.order - b.order)
    .map((s) => s.candidate);
}
