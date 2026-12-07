import { storedIdListing } from '@lifting-logbook/core';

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
