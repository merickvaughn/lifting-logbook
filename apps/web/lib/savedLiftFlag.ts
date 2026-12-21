import { isSameLift } from '@lifting-logbook/core';
import { plannedLiftName, type CustomLiftName } from './liftNames';

/**
 * The query flag saving a lift's settings leaves on the page it goes back to, naming the lift, so
 * that page can say so (#2416). A plain module, so a server page can read the flag.
 */
export const SAVED_LIFT_PARAM = 'saved';

/**
 * The flags Add Lift and a swap leave on Manage Lifts, naming the lift picked, so the page can say it
 * was added or swapped in (#2555).
 */
export const ADDED_LIFT_PARAM = 'added';
export const SWAPPED_LIFT_PARAM = 'swapped';

/** `path` with `flag` naming `lift`: by default, that `lift`'s settings were just saved. */
export function savedLiftHref(path: string, lift: string, flag: string = SAVED_LIFT_PARAM): string {
  return `${path}${path.includes('?') ? '&' : '?'}${flag}=${encodeURIComponent(lift)}`;
}

/**
 * The name the workout shows for the planned lift a search param names, or undefined when it names
 * none: the URL can hold any text. A custom lift is planned by its id and picked by its name, so
 * either matches.
 */
function plannedLiftNamed(
  value: string | string[] | undefined,
  planned: readonly { lift: string }[],
  customLifts: readonly CustomLiftName[],
): string | undefined {
  if (typeof value !== 'string') return undefined;
  const name = plannedLiftName(planned, customLifts);
  const lift = planned.find((p) => isSameLift(p.lift, value) || isSameLift(name(p.lift), value))?.lift;
  return lift === undefined ? undefined : name(lift);
}

/**
 * The message for a `saved` search param, or null when it names no lift the workout plans: only a
 * planned lift has settings to save here.
 */
export function savedLiftMessage(
  value: string | string[] | undefined,
  planned: readonly { lift: string }[],
  customLifts: readonly CustomLiftName[],
): string | null {
  const name = plannedLiftNamed(value, planned, customLifts);
  return name === undefined ? null : `Saved ${name}’s settings.`;
}

/**
 * The message for an `added` or `swapped` search param, or null when it names no lift the workout
 * now plans (#2555).
 */
export function pickedLiftMessage(
  flag: typeof ADDED_LIFT_PARAM | typeof SWAPPED_LIFT_PARAM,
  value: string | string[] | undefined,
  planned: readonly { lift: string }[],
  customLifts: readonly CustomLiftName[],
): string | null {
  const name = plannedLiftNamed(value, planned, customLifts);
  if (name === undefined) return null;
  return flag === ADDED_LIFT_PARAM ? `Added ${name}.` : `Swapped in ${name}.`;
}
