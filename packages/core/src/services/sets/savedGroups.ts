import { SAVED_GROUP_LIMITS } from "@lifting-logbook/types/values";
import { liftIdFor } from "../../catalog/liftIdentity";

/** Why a saved group of the wrong size is refused (#1742). */
const SIZE_MESSAGE =
  `A group has ${SAVED_GROUP_LIMITS.MIN_LIFTS} to ${SAVED_GROUP_LIMITS.MAX_LIFTS} lifts: ` +
  "two make a superset, three or more a circuit.";

/**
 * Why a saved group of `count` lifts is the wrong size, or `undefined` when it isn't (#1742): the
 * part of {@link savedGroupLiftsProblem} that doesn't depend on which lifts they are.
 */
export function savedGroupSizeProblem(count: number): string | undefined {
  return count < SAVED_GROUP_LIMITS.MIN_LIFTS || count > SAVED_GROUP_LIMITS.MAX_LIFTS ? SIZE_MESSAGE : undefined;
}

/**
 * Why a saved superset or circuit's lifts don't make a group, or `undefined` when they do (#1742).
 * The one check of a saved group's lifts, which the API, the `groups.csv` import and the Settings
 * editor all make: from `MIN_LIFTS` to `MAX_LIFTS` lifts, and no lift twice. Two spellings of one
 * catalog lift (`Squat`, `Back Squat`) are the same lift (`liftIdFor`). `nameOf` gives the
 * name the message shows for a lift, such as a custom lift's name for its id. A blank lift is the
 * caller's to report, since each names it its own way.
 */
export function savedGroupLiftsProblem(
  lifts: readonly string[],
  nameOf: (lift: string) => string = (lift) => lift,
): string | undefined {
  const size = savedGroupSizeProblem(lifts.length);
  if (size !== undefined) return size;
  const seen = new Set<string>();
  for (const lift of lifts) {
    const trimmed = lift.trim();
    const key = liftIdFor(trimmed);
    if (seen.has(key)) return `${nameOf(trimmed)} is in the group twice. A group has each lift once.`;
    seen.add(key);
  }
  return undefined;
}
