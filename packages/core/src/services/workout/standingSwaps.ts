import type { EquipmentItem } from '@lifting-logbook/types';
import { builtInLiftFor } from '../../catalog/builtInLift';
import { isLiftDoable } from '../../catalog/equipment';
import { liftIdFor, lookupByLift } from '../../catalog/liftIdentity';
import type { LiftOverride } from '../../models/LiftOverride';
import { applyLiftOverrides, nextReplaceOccurrence } from './applyLiftOverrides';

/** What decides a lifter's standing swaps (#2288). */
export interface StandingSwapInputs {
  /** The equipment the lifter has; undefined when no list is saved, which counts as everything. */
  owned: readonly EquipmentItem[] | undefined;
  /** Each lift's stored `substitutions`, by the name the lifter's metadata is stored under. */
  substitutions: Iterable<readonly [string, readonly string[]]>;
  /**
   * The lifter's custom lifts. One named as a catalog lift is the lifter's own movement, so it is
   * never swapped, and a substitution may name one.
   */
  customLifts: readonly { id: string; name: string }[];
}

/**
 * The lift a lifter's standing swap plans in place of a lift, or undefined when there is none
 * (#2288): the first of its `substitutions` the lifter can do, while they can't do the lift itself.
 * A substitution that is neither a catalog lift nor a custom one is skipped, since nothing is known
 * about it, and so is the lift under another spelling.
 */
export function standingSwapResolver(inputs: StandingSwapInputs): (lift: string) => string | undefined {
  const { owned } = inputs;
  if (owned === undefined) return () => undefined;
  const custom = new Set(inputs.customLifts.flatMap(({ id, name }) => [id, name]));
  const substitutionsFor = lookupByLift(inputs.substitutions);
  return (lift) => {
    if (custom.has(lift) || isLiftDoable(lift, owned)) return undefined;
    return substitutionsFor(lift)?.find(
      (swap) =>
        liftIdFor(swap) !== liftIdFor(lift) &&
        (custom.has(swap) || (builtInLiftFor(swap) !== undefined && isLiftDoable(swap, owned))),
    );
  };
}

/**
 * The `replace` overrides a lifter's standing swaps add to a workout, to apply after its `stored`
 * ones (#2288). Each swaps a slot of the day's own plan (`specLifts`). A lift the lifter added, or a
 * slot they have already swapped in this workout, even back to its own lift, stays as they left it.
 *
 * They are ordinary overrides, so `applyLiftOverrides` gives them every rule a Manage Lifts swap
 * has, and saving them after `stored` leaves the workout as it was planned.
 */
export function standingSwapOverrides(
  specLifts: readonly string[],
  stored: readonly LiftOverride[],
  swapFor: (lift: string) => string | undefined,
): LiftOverride[] {
  const swaps: LiftOverride[] = [];
  for (const { lift, occurrence = 0, replaces, added } of applyLiftOverrides(specLifts, stored).planned) {
    if (added || replaces !== undefined) continue;
    const swappedByHand = stored.some(
      (o) => o.action === 'replace' && o.lift === lift && (o.occurrence ?? 0) === occurrence,
    );
    const replacedBy = swappedByHand ? undefined : swapFor(lift);
    if (replacedBy === undefined) continue;
    swaps.push({
      lift,
      action: 'replace',
      replacedBy,
      ...(occurrence > 0 && { occurrence }),
      replacedByOccurrence: nextReplaceOccurrence(specLifts, [...stored, ...swaps], { lift, occurrence }, replacedBy),
    });
  }
  return swaps;
}
