import { sameWorkout } from '@lifting-logbook/core';
import type { TimerWorkoutKey } from '@lifting-logbook/core';

/**
 * The timer bar's **Auto next set** switch (#2886): what happens when a rest runs out, for one
 * workout, over the saved When a rest ends choice (`settings.behavior.countUp`), which it never
 * writes. One entry, like the stored run: another workout's key doesn't match it, so that workout
 * uses the saved choice. Kept in localStorage, so it lasts through a reload and an ended timer.
 * A store that can't be read or written fails open to the saved choice.
 */
export const REST_END_OVERRIDE_KEY = 'll.timer.restEnd.v1';

/** `countUp` chosen for `workout`, or `null` for none. */
export function loadRestEndOverride(workout: TimerWorkoutKey): boolean | null {
  try {
    const raw = window.localStorage.getItem(REST_END_OVERRIDE_KEY);
    if (raw === null) return null;
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) return null;
    const { workout: key, countUp } = parsed as { workout?: TimerWorkoutKey; countUp?: unknown };
    if (typeof countUp !== 'boolean' || typeof key !== 'object' || key === null) return null;
    return sameWorkout(key, workout) ? countUp : null;
  } catch {
    return null;
  }
}

export function saveRestEndOverride(workout: TimerWorkoutKey, countUp: boolean): void {
  try {
    window.localStorage.setItem(REST_END_OVERRIDE_KEY, JSON.stringify({ workout, countUp }));
  } catch {
    // A full or disabled store: the switch still holds for this page.
  }
}
