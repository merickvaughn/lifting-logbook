import { canonicalAliasFor, complexIdOf } from '@lifting-logbook/core';

/**
 * The names no custom lift can take, which both the custom-lift API and the custom-lift import
 * (#1531) refuse, so the two can't drift apart. `name` is trimmed by both callers.
 */

/**
 * A built-in lift's name in any case (#911), or a `complex:` row's (#1495): a custom lift by such a
 * name would never be reachable by it, or would plan as a complex.
 */
export function isReservedLiftName(name: string): boolean {
  return canonicalAliasFor(name) !== undefined || complexIdOf(name) !== undefined;
}

/**
 * One of the account's complexes' names, ignoring case (#1506): the timer and a lift's settings find
 * a lift by the name a plan shows, so the two would read as one.
 */
export function isComplexName(name: string, complexes: readonly { name: string }[]): boolean {
  const lower = name.toLowerCase();
  return complexes.some((c) => c.name.toLowerCase() === lower);
}
