import type { TimerAlerts } from '@lifting-logbook/core';
import { buzz, playSound, releaseWakeLock, requestWakeLock } from './timerAlerts';

/**
 * The timer's alerts on web — WebAudio, `navigator.vibrate` and the Screen Wake Lock
 * API, from `./timerAlerts` — behind the `TimerAlerts` interface `useWorkoutTimer`
 * drives. Mobile supplies its own implementation.
 *
 * Each method calls through rather than holding the function, so a test that mocks
 * `./timerAlerts` mocks these too.
 */
export const webTimerAlerts: TimerAlerts = {
  play: (cue, behavior) => playSound(cue, behavior),
  vibrate: (mode, pattern) => buzz(mode, pattern),
  requestWakeLock: () => requestWakeLock(),
  releaseWakeLock: (lock) => releaseWakeLock(lock),
};
