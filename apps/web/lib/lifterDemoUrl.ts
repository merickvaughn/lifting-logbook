import { lookupByLift, lookupLift } from '@lifting-logbook/core';
import type { LiftMetadataResponse } from '@lifting-logbook/types';
import type { CustomLiftName } from '@/lib/liftNames';

/** A lift's stored metadata row, cut down to the lifter's own how-to link (#2293). */
export type LifterDemoLink = Pick<LiftMetadataResponse, 'lift' | 'demoUrl'>;

/**
 * Finds the lifter's own how-to link for a lift, by any name a page has for it. A row is stored
 * under the name the program uses: for a custom lift that can be its id or its name, so either
 * finds the other, and a catalog lift's link is found under any of its spellings.
 */
export function lifterDemoUrlFor(
  links: readonly LifterDemoLink[],
  customLifts: readonly CustomLiftName[],
): (lift: string) => string | undefined {
  // Only rows with a link, so a row stored without one (a progression set at import, say) doesn't
  // hide a link under the lift's other spelling.
  const entries = links.flatMap(({ lift, demoUrl }) => (demoUrl ? [[lift, demoUrl] as const] : []));
  const exact = new Map(entries);
  const bySpelling = lookupByLift(entries);
  return (lift) => {
    // A custom lift named like a catalog one is the lifter's own lift, not the catalog's.
    const { custom } = lookupLift(lift, customLifts);
    return custom ? (exact.get(lift) ?? exact.get(custom.id) ?? exact.get(custom.name)) : bySpelling(lift);
  };
}
