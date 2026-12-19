import { liftListing } from './liftNames';
import { loadCustomLiftNames } from './loadWorkoutPlan';

/**
 * A browser title (#2523): the page's own name first, then what contains it, then the app, as
 * Settings writes "Units — Settings — Lifting Logbook". The tab, the history list and a screen
 * reader then say which page it is (WCAG 2.2 SC 2.4.2).
 */
export function pageTitle(...parts: string[]): string {
  return [...parts, 'Lifting Logbook'].join(' — ');
}

/**
 * A lift's name for a title, as its page's heading shows it. A catalog lift costs no request; a
 * lift that may be a custom one's id reads the custom lifts, and shows its id if that read fails.
 */
export async function liftTitleName(lift: string): Promise<string> {
  return liftListing([lift], await loadCustomLiftNames([lift], 'PageTitle'))(lift);
}
