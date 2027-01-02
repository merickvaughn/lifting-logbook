// The timer's sounds on the phone (#3082): the web's cues (view-models' `TIMER_SOUND_RECIPES`),
// played by the app's native module, which renders the same tones the web's oscillators do. Android
// only; on iOS, and on a development build older than the module's `play`, the timer stays silent
// and still vibrates.
import type { TimerBehavior, TimerCue } from '@lifting-logbook/core';
import { TIMER_SOUND_RECIPES, alertWantsSound } from '@lifting-logbook/view-models/timer';

import { WorkoutTimer } from '../modules/workout-timer';

/** True where the phone can play the timer's sounds. */
export function canPlayTimerSounds(): boolean {
  return typeof WorkoutTimer?.play === 'function';
}

/**
 * Plays a cue at the timer's volume, if the alert mode allows sound. A preview passes an alert of
 * `Beep`, so it is heard whatever the Alert setting is, as on the web.
 */
export function playTimerCue(cue: TimerCue, behavior: Pick<TimerBehavior, 'alert' | 'volume' | 'audioSession'>): void {
  if (cue === 'none' || !alertWantsSound(behavior.alert) || behavior.volume <= 0) return;
  if (!WorkoutTimer || !canPlayTimerSounds()) return;
  try {
    WorkoutTimer.play(TIMER_SOUND_RECIPES[cue], Math.min(100, behavior.volume) / 100, behavior.audioSession);
  } catch (err) {
    // A sound is an alert on top of the timer: a refusal must not stop the tick.
    console.warn('[timer] sound failed', err);
  }
}
