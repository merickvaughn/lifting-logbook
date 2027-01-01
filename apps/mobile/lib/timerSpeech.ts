// The timer's phase said aloud on the phone (#3396), through expo-speech (Android's TextToSpeech),
// with the web's words (core's `phaseSpeech`) and rules: only with Say the phase aloud on, and only
// where the alert mode and volume let the timer make a sound, as on the web (apps/web/lib/timerSpeech).
// https://docs.expo.dev/versions/latest/sdk/speech/
import { pickTimerVoice, timerVoicesFor, type TimerBehavior, type TimerVoiceOption } from '@lifting-logbook/core';
import * as Speech from 'expo-speech';

/** The app's language: the voices the picker lists. */
const LANGUAGE = 'en';

/** The phone's own locale (`en-US`), whose voices the picker lists first. */
function deviceLocale(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().locale;
  } catch {
    return '';
  }
}

/** The device's voices, read once: TextToSpeech lists them only after it has started. */
let voices: TimerVoiceOption[] | null = null;
let loading: Promise<TimerVoiceOption[]> | null = null;

/** The voices already read, or `null` before they are. */
export function readTimerVoices(): TimerVoiceOption[] | null {
  return voices;
}

/** The device's voices in the app's language, the phone's own locale first; `[]` where it has none. */
export function loadTimerVoices(): Promise<TimerVoiceOption[]> {
  if (voices) return Promise.resolve(voices);
  loading ??= Speech.getAvailableVoicesAsync()
    .then((found) => {
      const options = found.map((v) => ({ id: v.identifier, name: v.name, lang: v.language }));
      voices = timerVoicesFor(options, LANGUAGE, deviceLocale());
      return voices;
    })
    .catch((err: unknown) => {
      console.warn('[timer] could not list voices', err);
      return [];
    })
    .finally(() => {
      loading = null;
    });
  return loading;
}

/**
 * The voice the timer speaks with: the chosen one when this phone has it, else a male voice where
 * one is known, else `null`, the phone's default voice.
 */
export function timerVoice(available: readonly TimerVoiceOption[], chosen: string): TimerVoiceOption | null {
  return pickTimerVoice(available, chosen, LANGUAGE, deviceLocale());
}

/** True when the alert mode and volume let the timer make a sound. */
function audible(behavior: Pick<TimerBehavior, 'alert' | 'volume'>): boolean {
  return (behavior.alert === 'Both' || behavior.alert === 'Beep') && behavior.volume > 0;
}

/** Stops anything being said, so a new phase never talks over the last. */
export function cancelSpeech(): void {
  Speech.stop().catch(() => undefined);
}

/**
 * Says `text` in the timer's voice at the master volume, if the alert mode allows sound, after
 * stopping whatever was being said. Before the voices are read, the phone's default voice speaks.
 */
export function speak(text: string, behavior: Pick<TimerBehavior, 'alert' | 'volume' | 'voice'>): void {
  cancelSpeech();
  if (!text || !audible(behavior)) return;
  const voice = voices ? timerVoice(voices, behavior.voice.phone) : null;
  if (!voices) void loadTimerVoices();
  try {
    Speech.speak(text, {
      language: voice?.lang ?? LANGUAGE,
      volume: Math.min(100, behavior.volume) / 100,
      ...(voice ? { voice: voice.id } : {}),
    });
  } catch (err) {
    // A refused or missing voice must not break the tick.
    console.warn('[timer] speech failed', err);
  }
}

/** Forgets the voices read, for tests. */
export function resetTimerVoices(): void {
  voices = null;
  loading = null;
}
