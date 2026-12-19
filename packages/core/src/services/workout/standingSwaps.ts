import type { EquipmentItem } from '@lifting-logbook/types';
import { builtInLiftFor } from '../../catalog/builtInLift';
import { isLiftDoable } from '../../catalog/equipment';
import { liftIdFor, lookupByLift } from '../../catalog/liftIdentity';
import { legacyEncodedLiftName } from '../../catalog/muscles';
import type { LiftOverride } from '../../models/LiftOverride';
import { applyLiftOverrides, nextReplaceOccurrence, type PlannedLift } from './applyLiftOverrides';

/** A lift's stored row, as far as swaps read it. `lift` is the name it is stored under. */
export interface LiftSubstitutions {
  lift: string;
  substitutions: readonly string[];
}

/** What decides a lifter's standing swaps (#2288). */
export interface StandingSwapInputs {
  /** The equipment the lifter has; undefined when no list is saved, which counts as everything. */
  owned: readonly EquipmentItem[] | undefined;
  /** Every lift the lifter has stored metadata for. */
  metadata: readonly LiftSubstitutions[];
  /**
   * The lifter's custom lifts. One named as a catalog lift is the lifter's own movement, so it is
   * never swapped, and a substitution may name one.
   */
  customLifts: readonly { id: string; name: string }[];
}

/** One lift's equipment, for a lift the lifter can't do (#2288). */
export interface UndoableLift {
  /** The row its `substitutions` are stored in; absent when it has none yet. */
  row?: LiftSubstitutions;
  /**
   * Its substitutions the lifter can do, in their order. The first is the standing swap: the lift
   * planned in its place.
   */
  swaps: string[];
}

/**
 * The stored row a lift's `substitutions` are read from (#2288): the one under its own name, else
 * one under another spelling of it, the first by name when there are several, since the rows come
 * in no set order. A row stored under a lift's old URL-encoded name counts as its row when it has no
 * other (#1017).
 */
export function substitutionsRowLookup<T extends LiftSubstitutions>(metadata: readonly T[]): (lift: string) => T | undefined {
  const rows = [...metadata].sort((a, b) => (a.lift < b.lift ? -1 : a.lift > b.lift ? 1 : 0));
  return lookupByLift([
    ...rows.map((row) => [row.lift, row] as const),
    ...rows.flatMap((row) => {
      const name = legacyEncodedLiftName(row.lift);
      return name === undefined ? [] : [[name, row] as const];
    }),
  ]);
}

/**
 * Looks up a lift the lifter can't do with their equipment, and what it is swapped for (#2288).
 * Undefined for a lift they can do, which no swap applies to, and for every lift with no saved list.
 *
 * A substitution that is neither a catalog lift nor a custom one is skipped, since nothing is known
 * about it, and so is the lift itself under another spelling. Its row is {@link substitutionsRowLookup}'s.
 */
export function undoableLiftLookup(inputs: StandingSwapInputs): (lift: string) => UndoableLift | undefined {
  const { owned, metadata } = inputs;
  if (owned === undefined) return () => undefined;
  const custom = new Set(inputs.customLifts.flatMap(({ id, name }) => [id, name]));
  const rowFor = substitutionsRowLookup(metadata);
  return (lift) => {
    if (custom.has(lift) || isLiftDoable(lift, owned)) return undefined;
    const row = rowFor(lift);
    const swaps = (row?.substitutions ?? []).filter(
      (swap) =>
        liftIdFor(swap) !== liftIdFor(lift) &&
        (custom.has(swap) || (builtInLiftFor(swap) !== undefined && isLiftDoable(swap, owned))),
    );
    return { ...(row && { row }), swaps };
  };
}

/** The lift planned in place of a lift wherever it is planned, or undefined for none. */
export function standingSwapResolver(inputs: StandingSwapInputs): (lift: string) => string | undefined {
  const lookup = undoableLiftLookup(inputs);
  return (lift) => lookup(lift)?.swaps[0];
}

/**
 * Whether a standing swap may take `planned`'s slot: it is the day's own plan, as the lifter left
 * it. A lift they added, or a slot they swapped in this workout, even back to its own lift, is not.
 */
export function takesStandingSwap(stored: readonly LiftOverride[], planned: PlannedLift): boolean {
  const { lift, occurrence = 0, replaces, added } = planned;
  return (
    !added &&
    replaces === undefined &&
    !stored.some((o) => o.action === 'replace' && o.lift === lift && (o.occurrence ?? 0) === occurrence)
  );
}

/**
 * The `replace` overrides a lifter's standing swaps add to a workout, to apply after its `stored`
 * ones (#2288), each in a slot {@link takesStandingSwap} allows.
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
  for (const planned of applyLiftOverrides(specLifts, stored).planned) {
    const { lift, occurrence = 0 } = planned;
    const replacedBy = takesStandingSwap(stored, planned) ? swapFor(lift) : undefined;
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
