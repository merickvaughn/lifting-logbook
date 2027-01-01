import { liftIdFor, lookupLift } from '@lifting-logbook/core';
import type { LiftMetadataResponse } from '@lifting-logbook/types';
import type { CustomLiftName } from './liftNames';

// Moved from apps/web/lib/lifterDemoUrl.ts so the phone's lift detail shows the same link (#3423).

/** A lift's stored metadata row, cut down to the lifter's own how-to link (#2293). */
export type LifterDemoLink = Pick<LiftMetadataResponse, 'lift' | 'demoUrl'>;

/**
 * Which lift a name means, the same for every name of one lift: a custom lift's id and name, or a
 * catalog lift's spellings. A custom lift named like a catalog one is the lifter's own lift.
 */
function identityIn(customLifts: readonly CustomLiftName[]): (lift: string) => string {
  return (lift) => {
    const { custom } = lookupLift(lift, customLifts);
    return custom ? `custom:${custom.id}` : liftIdFor(lift);
  };
}

/**
 * Finds the lifter's own how-to link for a lift, by any name a page has for it. A row is stored
 * under the name the program uses, so the exact name's link comes first, then any other name's
 * (`identityIn`).
 */
export function lifterDemoUrlFor(
  links: readonly LifterDemoLink[],
  customLifts: readonly CustomLiftName[],
): (lift: string) => string | undefined {
  // Only rows with a link, so a row stored without one (a progression set at import, say) doesn't
  // hide a link under the lift's other spelling.
  const identity = identityIn(customLifts);
  const exact = new Map<string, string>();
  const byIdentity = new Map<string, string>();
  for (const { lift, demoUrl } of links) {
    if (!demoUrl) continue;
    exact.set(lift, demoUrl);
    const id = identity(lift);
    if (!byIdentity.has(id)) byIdentity.set(id, demoUrl);
  }
  return (lift) => exact.get(lift) ?? byIdentity.get(identity(lift));
}

/**
 * The other names `lift` has a link stored under. Changing its link clears theirs, so every workout
 * shows the one saved, whichever name its program uses.
 */
export function otherLinkedNames(
  links: readonly LifterDemoLink[],
  customLifts: readonly CustomLiftName[],
  lift: string,
): string[] {
  const identity = identityIn(customLifts);
  return links
    .filter((row) => row.demoUrl && row.lift !== lift && identity(row.lift) === identity(lift))
    .map((row) => row.lift);
}
