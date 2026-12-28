// What the workout timer says, and what a settings change does to the running phase: the pure parts
// of web's `useWorkoutTimer`, shared with the mobile timer (#3149). Each app's hook drives the run
// through core's `reduceTimerRun`; these are the words both say about it.
import { buildTimerQueue, phaseDuration, phaseRemaining, reanchorIndex } from '@lifting-logbook/core';
import type { TimerLiftPlan, TimerRunState, TimerSettings } from '@lifting-logbook/core';

/** What both surfaces say once the last timed set is behind the lifter (#1921). */
export const WORKOUT_FINISHED_LABEL = 'Every timed set is done';

/** What both surfaces say when the current countdown is reset (#2187), before the phase. */
export const RESET_ANNOUNCEMENT = 'Countdown reset';

/** What both surfaces say on a pause or a resume (#2310), before the phase. */
export const PAUSED_ANNOUNCEMENT = 'Paused';
export const RESUMED_ANNOUNCEMENT = 'Resumed';

/**
 * Said with {@link WORKOUT_FINISHED_LABEL}: timing a set doesn't record it (#1977). Start Logging
 * opens the logger, where the timer runs beside each set's Log (#2709); on the logger itself the
 * sets are on the screen (#3067).
 */
export const TIMER_LOGS_NOTHING = 'Timing a set doesn’t record it';
export const TIMER_LOGS_NOTHING_HINT = `${TIMER_LOGS_NOTHING}: log each set’s reps with Start Logging`;
export const TIMER_LOGS_NOTHING_HERE = `${TIMER_LOGS_NOTHING}: log each set’s reps below`;

/** The timer sheet's way back to the sets once every timed set is done (#3067). */
export const LOG_YOUR_SETS_LABEL = 'Log your sets';

/** A settings change that changed the length of the phase running at the time (#2633). */
export interface RunningPhaseChange {
  /** The running phase's label, such as "Rest". */
  label: string;
  /** Its seconds left under the new settings; zero or less once the change has used them up. */
  remaining: number;
}

/**
 * What changing `before` to `after` does to the run's current phase: `undefined` when nothing is
 * running, the phase can't be found in either queue, or its length is unchanged.
 */
export function runningPhaseChange(
  lifts: readonly TimerLiftPlan[],
  before: TimerSettings,
  after: TimerSettings,
  run: TimerRunState | null,
  now: number,
): RunningPhaseChange | undefined {
  if (!run) return undefined;
  const phaseIn = (settings: TimerSettings) => {
    const queue = buildTimerQueue(lifts, settings);
    const at = reanchorIndex(queue, run.on);
    return at.exact ? queue[at.index] : undefined;
  };
  const was = phaseIn(before);
  const is = phaseIn(after);
  if (!was || !is || phaseDuration(was, run) === phaseDuration(is, run)) return undefined;
  return { label: is.label, remaining: phaseRemaining(is, run, now) };
}
