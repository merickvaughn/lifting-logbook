import type { TimerAlertMode, TimerBehavior, TimerSound } from './types';

/**
 * Something the timer can play: a sound the lifter picks, or the fixed `start` chirp
 * the Start control plays (on web, the gesture that unlocks audio).
 */
export type TimerCue = TimerSound | 'start';

/** A held screen wake lock. A platform may revoke it, which sets `released`. */
export interface TimerWakeLock {
  readonly released: boolean;
  release(): Promise<void>;
}

/**
 * The timer's alerts: sound, vibration and screen wake lock.
 *
 * Each app supplies its own: web over WebAudio, `navigator.vibrate` and the Screen
 * Wake Lock API; mobile over Expo's audio, haptics and keep-awake modules. Every
 * method is optional by nature (audio can be refused, vibration is absent on
 * desktop, a wake lock can be denied), so an implementation never throws: it does
 * nothing, or resolves `null`.
 */
export interface TimerAlerts {
  /** Plays `cue` at the master volume, if the alert mode allows sound. `none` plays nothing. */
  play(cue: TimerCue, behavior: Pick<TimerBehavior, 'alert' | 'volume' | 'audioSession'>): void;
  /** Vibrates in `pattern` (milliseconds on, off, on…), if the alert mode allows it. */
  vibrate(mode: TimerAlertMode, pattern: number | number[]): void;
  /** Keeps the screen on, or resolves `null` where that isn't possible right now. */
  requestWakeLock(): Promise<TimerWakeLock | null>;
  /** Lets the screen sleep again. Tolerates `null` and a lock already revoked. */
  releaseWakeLock(lock: TimerWakeLock | null): Promise<void>;
}
