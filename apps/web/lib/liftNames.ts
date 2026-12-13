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

/**
 * The spelling that made `name` match `query` when its name alone doesn't contain the query, so
 * a picker can show why it was offered: "RDL" for Romanian Deadlift (#2164). Prefers a written
 * spelling to the catalog id ("Barbell Thruster", not "thruster"); an id is shown with spaces for
 * hyphens. `undefined` when the name itself matches, or the query is empty.
 */
export function matchedSpelling(name: string, query: string): string | undefined {
  const q = query.trim().toLowerCase();
  if (q === '' || name.toLowerCase().includes(q)) return undefined;
  const hits = liftSpellings(name).filter((spelling) => spelling.toLowerCase().includes(q));
  const written = hits.find((spelling) => !/^[a-z0-9-]+$/.test(spelling));
  return written ?? hits[0]?.replace(/-/g, ' ');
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
