// The timer's phase said aloud (#2712), through the browser's speech synthesis.
//
// Like the sounds in ./timerAlerts, it is optional by nature: some browsers have no voice, and a
// refused one must never break the timer's tick. So each call is feature-detected and fails
// silently, and a caller asks `willSpeak` first so a phase is never left with neither a voice nor
// its beep. https://webaudio.github.io/web-speech-api/#tts-section

import type { TimerBehavior } from '@lifting-logbook/core';

/** Speech waiting for its beep to finish, so the two don't talk over each other. */
let pendingSpeech: ReturnType<typeof setTimeout> | null = null;

/** True where the browser can speak (the Web Speech API's `speechSynthesis`). */
export function supportsSpeech(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.speechSynthesis !== 'undefined' &&
    typeof window.SpeechSynthesisUtterance !== 'undefined'
  );
}

/** True when the alert mode and volume let the timer make a sound, as they do a beep. */
function audible(behavior: Pick<TimerBehavior, 'alert' | 'volume'>): boolean {
  return (behavior.alert === 'Both' || behavior.alert === 'Beep') && behavior.volume > 0;
}

/**
 * Whether the timer will say a phase aloud under these settings: the setting is on, the browser
 * can speak, and the alert mode and volume let the timer make a sound. Where it won't, the beep
 * plays whatever Keep the beep says, so no phase starts silently.
 */
export function willSpeak(behavior: Pick<TimerBehavior, 'speak' | 'alert' | 'volume'>): boolean {
  return behavior.speak && audible(behavior) && supportsSpeech();
}

/** Stops anything still being said, or waiting to be, so a new phase never talks over the last. */
export function cancelSpeech(): void {
  if (pendingSpeech !== null) clearTimeout(pendingSpeech);
  pendingSpeech = null;
  if (!supportsSpeech()) return;
  try {
    window.speechSynthesis.cancel();
  } catch {
    // Nothing to stop.
  }
}

/**
 * Says `text` after `delaySeconds`, at the master volume, if the alert mode allows sound, after
 * stopping whatever was being said. Returns whether it will be said: `false` where the browser
 * can't speak, or the mode or volume keeps the timer quiet.
 */
export function speak(
  text: string,
  behavior: Pick<TimerBehavior, 'alert' | 'volume'>,
  delaySeconds = 0,
): boolean {
  cancelSpeech();
  if (!text || !audible(behavior) || !supportsSpeech()) return false;
  const say = () => {
    pendingSpeech = null;
    try {
      const utterance = new window.SpeechSynthesisUtterance(text);
      utterance.volume = Math.min(100, behavior.volume) / 100;
      window.speechSynthesis.speak(utterance);
    } catch {
      // A refused or broken voice must not break the tick.
    }
  };
  if (delaySeconds > 0) pendingSpeech = setTimeout(say, delaySeconds * 1000);
  else say();
  return true;
}
