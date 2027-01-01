// The timer's phase said aloud (#2712), through the browser's speech synthesis.
//
// Like the sounds in ./timerAlerts, it is optional by nature: some browsers have no voice, a
// phone may have no voice data installed, and Chrome refuses to speak before the lifter has
// tapped the page. None of those raise an error the caller sees, so the timer asks `willSpeak`
// first and beeps whenever the voice might not be heard: no phase starts silently.
// https://webaudio.github.io/web-speech-api/#tts-section

import { pickTimerVoice, timerVoicesFor, type TimerBehavior, type TimerVoiceOption } from '@lifting-logbook/core';

/** Speech waiting for its beep to finish, so the two don't talk over each other. */
let pendingSpeech: ReturnType<typeof setTimeout> | null = null;

/** True where the browser has the Web Speech API's `speechSynthesis`. */
function hasSpeechApi(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.speechSynthesis !== 'undefined' &&
    typeof window.SpeechSynthesisUtterance !== 'undefined'
  );
}

/**
 * True where the browser can speak: it has the API and at least one voice. Chrome loads its
 * voices after the page, so this reads false until they arrive; see {@link onVoicesChanged}.
 */
export function supportsSpeech(): boolean {
  if (!hasSpeechApi()) return false;
  try {
    return window.speechSynthesis.getVoices().length > 0;
  } catch {
    return false;
  }
}

/** The page's language (`en`), the voices the picker lists, and the lifter's own locale first. */
function languages(): { language: string; locale: string } {
  return {
    language: document.documentElement.lang || 'en',
    locale: typeof navigator !== 'undefined' ? navigator.language : '',
  };
}

/** The browser's voices in the page's language, as the timer's Voice picker lists them (#3396). */
export function timerVoices(): TimerVoiceOption[] {
  if (!hasSpeechApi()) return [];
  try {
    const voices = window.speechSynthesis.getVoices().map((v) => ({ id: v.voiceURI, name: v.name, lang: v.lang }));
    const { language, locale } = languages();
    return timerVoicesFor(voices, language, locale);
  } catch {
    return [];
  }
}

/**
 * The voice the timer speaks with (#3396): the chosen one when this browser has it, else a male
 * voice where one is known, else `null`, the browser's default.
 */
export function timerVoice(chosen: string): SpeechSynthesisVoice | null {
  if (!hasSpeechApi()) return null;
  try {
    const voices = window.speechSynthesis.getVoices();
    const { language, locale } = languages();
    const picked = pickTimerVoice(
      voices.map((v) => ({ id: v.voiceURI, name: v.name, lang: v.lang })),
      chosen,
      language,
      locale,
    );
    return picked ? (voices.find((v) => v.voiceURI === picked.id) ?? null) : null;
  } catch {
    return null;
  }
}

/** Calls `listener` when the browser's voices load or change; returns the unsubscribe. */
export function onVoicesChanged(listener: () => void): () => void {
  if (!hasSpeechApi() || typeof window.speechSynthesis.addEventListener !== 'function') return () => undefined;
  window.speechSynthesis.addEventListener('voiceschanged', listener);
  return () => window.speechSynthesis.removeEventListener('voiceschanged', listener);
}

/** True when the alert mode and volume let the timer make a sound, as they do a beep. */
function audible(behavior: Pick<TimerBehavior, 'alert' | 'volume'>): boolean {
  return (behavior.alert === 'Both' || behavior.alert === 'Beep') && behavior.volume > 0;
}

/**
 * True once the lifter has interacted with the page: Chrome won't speak before that. A browser
 * without `navigator.userActivation` is taken at its word.
 * https://html.spec.whatwg.org/multipage/interaction.html#the-useractivation-interface
 */
function activated(): boolean {
  const activation = (navigator as Navigator & { userActivation?: { hasBeenActive: boolean } }).userActivation;
  return activation ? activation.hasBeenActive : true;
}

/**
 * Whether a phase will be heard aloud under these settings: the setting is on, the browser has a
 * voice and has been tapped, and the alert mode and volume let the timer make a sound. Where it
 * won't, the beep plays whatever Keep the beep says.
 */
export function willSpeak(behavior: Pick<TimerBehavior, 'speak' | 'alert' | 'volume'>): boolean {
  return behavior.speak && audible(behavior) && supportsSpeech() && activated();
}

/** Stops anything still being said, or waiting to be, so a new phase never talks over the last. */
export function cancelSpeech(): void {
  if (pendingSpeech !== null) clearTimeout(pendingSpeech);
  pendingSpeech = null;
  if (!hasSpeechApi()) return;
  try {
    window.speechSynthesis.cancel();
  } catch {
    // Nothing to stop.
  }
}

/**
 * Says `text` after `delaySeconds`, in the timer's voice at the master volume, if the alert mode
 * allows sound, after stopping whatever was being said.
 */
export function speak(
  text: string,
  behavior: Pick<TimerBehavior, 'alert' | 'volume' | 'voice'>,
  delaySeconds = 0,
): void {
  cancelSpeech();
  if (!text || !audible(behavior) || !hasSpeechApi()) return;
  const say = () => {
    pendingSpeech = null;
    try {
      const utterance = new window.SpeechSynthesisUtterance(text);
      utterance.volume = Math.min(100, behavior.volume) / 100;
      const voice = timerVoice(behavior.voice.web);
      if (voice) {
        utterance.voice = voice;
        utterance.lang = voice.lang;
      }
      window.speechSynthesis.speak(utterance);
    } catch {
      // A refused or broken voice must not break the tick.
    }
  };
  if (delaySeconds > 0) pendingSpeech = setTimeout(say, delaySeconds * 1000);
  else say();
}
