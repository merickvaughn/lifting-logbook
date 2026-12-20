import { isSameLift } from '@lifting-logbook/core';
import { plannedLiftName, type CustomLiftName } from './liftNames';

/**
 * The query flag saving a lift's settings leaves on the page it goes back to, naming the lift, so
 * that page can say so (#2416). A plain module, so a server page can read the flag.
 */
export const SAVED_LIFT_PARAM = 'saved';

/** `path` with the flag saying `lift`'s settings were just saved. */
export function savedLiftHref(path: string, lift: string): string {
  return `${path}${path.includes('?') ? '&' : '?'}${SAVED_LIFT_PARAM}=${encodeURIComponent(lift)}`;
}

/**
 * The message for a `saved` search param, or null when it names no lift the workout plans: the URL
 * can hold any text, and only a planned lift has settings to save here.
 */
export function savedLiftMessage(
  value: string | string[] | undefined,
  planned: readonly { lift: string }[],
  customLifts: readonly CustomLiftName[],
): string | null {
  const lift = typeof value === 'string' ? planned.find((p) => isSameLift(p.lift, value))?.lift : undefined;
  return lift === undefined ? null : `Saved ${plannedLiftName(planned, customLifts)(lift)}’s settings.`;
}
