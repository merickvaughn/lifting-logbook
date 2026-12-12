import { liftSpellings, storedIdListing } from '@lifting-logbook/core';

/**
 * Whether a lift picker's option `name` matches what the lifter typed: any spelling of the lift
 * (its name, catalog id or an alias) containing `query`, ignoring case, so "barbell thruster"
 * finds Thruster (#2117). An empty query matches every lift.
 */
export function liftMatchesQuery(name: string, query: string): boolean {
  const q = query.trim().toLowerCase();
  return liftSpellings(name).some((spelling) => spelling.toLowerCase().includes(q));
}

export type CustomLiftName = { id: string; name: string };

/**
 * What to list and show each stored `lift` as: a custom lift's name for its id, which import
 * stores its sets under (#1290, #1503), otherwise `storedIdListing`'s name.
 */
export function liftListing(names: Iterable<string>, customLifts: readonly CustomLiftName[]): (name: string) => string {
  const custom = new Map(customLifts.map((lift) => [lift.id, lift.name]));
  const listing = storedIdListing(names);
  return (name) => custom.get(name) ?? listing(name);
}

export const NO_CUSTOM_LIFTS: readonly CustomLiftName[] = [];

/**
 * What a workout's pages show each stored `lift` as, listed against its planned lifts (#1780), so
 * every list on one page names a lift the same way.
 */
export function plannedLiftName(
  planned: readonly { lift: string }[],
  customLifts: readonly CustomLiftName[] = NO_CUSTOM_LIFTS,
): (name: string) => string {
  return liftListing(
    planned.map((d) => d.lift),
    customLifts,
  );
}
