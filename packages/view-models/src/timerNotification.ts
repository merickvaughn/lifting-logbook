import { formatDuration, phaseEndedAt, phaseRemaining, phaseSubLabel, phaseSubject } from '@lifting-logbook/core';
import type { TimerPhase, TimerRunState } from '@lifting-logbook/core';

/**
 * The workout timer's phone notification (#3081): what it says and which buttons it carries.
 * Shown through the service worker (`public/sw.js`) by `useTimerNotification`.
 */

/** One notification for the run, replaced at each change rather than stacked. */
export const TIMER_NOTIFICATION_TAG = 'll-timer';

/** The message `public/sw.js` posts to the page when a button is tapped. Keep the two in step. */
export const TIMER_ACTION_MESSAGE = 'll-timer-action';

/** The buttons: Chrome on Android shows at most two (the owner chose these, #3081). */
export type TimerNotificationAction = 'pause' | 'resume' | 'skip';

export const TIMER_NOTIFICATION_ACTIONS: readonly TimerNotificationAction[] = ['pause', 'resume', 'skip'];

export function isTimerNotificationAction(value: unknown): value is TimerNotificationAction {
  return typeof value === 'string' && (TIMER_NOTIFICATION_ACTIONS as readonly string[]).includes(value);
}

/**
 * The options passed to `showNotification`. The DOM typings leave out `actions`, `renotify` and
 * `vibrate`, which Chrome supports, so they are declared here.
 */
export interface TimerNotificationOptions {
  body: string;
  tag: string;
  /**
   * Sound and vibration again on a replacement: only when a phase began while the page was hidden
   * or its window not focused (#3387).
   */
  renotify: boolean;
  silent: boolean;
  vibrate?: number[];
  icon: string;
  actions: { action: TimerNotificationAction; title: string }[];
  /** Where a tap returns: the page the run is on. Read by `public/sw.js`. */
  data: { url: string };
}

export interface TimerNotificationContent {
  title: string;
  options: TimerNotificationOptions;
}

/** "2:32 PM" in the lifter's own clock format. */
function clockTime(epochMs: number): string {
  return new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).format(epochMs);
}

/**
 * The notification for `phase` of `run` at `now`. Its text is fixed until it is replaced, so it says
 * when the phase ends ("Rest · ends 2:32 PM"), not a running clock; while paused, the time left.
 * `alert` makes it sound and vibrate: a phase that began while the page wasn't in front.
 */
export function timerNotificationContent(
  phase: TimerPhase,
  run: TimerRunState,
  now: number,
  { url, alert, formatClock = clockTime }: { url: string; alert: boolean; formatClock?: (epochMs: number) => string },
): TimerNotificationContent {
  const paused = run.pausedAt !== null;
  const remaining = phaseRemaining(phase, run, now);
  const endsAt = phaseEndedAt(phase, run);
  const title = paused
    ? `Paused · ${phase.label}, ${formatDuration(Math.max(0, Math.ceil(remaining)))} left`
    : remaining > 0
      ? `${phase.label} · ends ${formatClock(endsAt)}`
      : `${phase.label} · ended ${formatClock(endsAt)}`;
  return {
    title,
    options: {
      // The lift, then the line the timer shows under the dial: the set and its weight, or, on a
      // rest, the set up next. With the phone out of reach, the weight is what the lifter wants.
      body: `${phaseSubject(phase)} · ${phaseSubLabel(phase)}`,
      tag: TIMER_NOTIFICATION_TAG,
      renotify: alert,
      silent: !alert,
      ...(alert && { vibrate: [200, 100, 200] }),
      icon: '/icons/icon-192.png',
      actions: [
        paused ? { action: 'resume', title: 'Resume' } : { action: 'pause', title: 'Pause' },
        { action: 'skip', title: 'Skip' },
      ],
      data: { url },
    },
  };
}
