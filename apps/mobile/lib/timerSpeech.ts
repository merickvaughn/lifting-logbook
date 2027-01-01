// The timer's phase said aloud on the phone (#3396), through expo-speech (Android's TextToSpeech),
// with the web's words (core's `phaseSpeech`) and rules: only with Say the phase aloud on, and only
// where the alert mode and volume let the timer make a sound, as on the web (apps/web/lib/timerSpeech).
// https://docs.expo.dev/versions/latest/sdk/speech/
import {
  pickTimerVoice,
  timerSpeechAudible as audible,
  timerVoicesFor,
  type TimerBehavior,
  type TimerVoiceOption,
} from '@lifting-logbook/core';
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

/**
 * The device's voices, once read. TextToSpeech lists none until its engine has started, so an empty
 * list isn't kept: the next phase or the settings read them again.
 */
let voices: TimerVoiceOption[] | null = null;
let loading: Promise<TimerVoiceOption[]> | null = null;
/** Bumped by `resetTimerVoices`, so a read still in flight then doesn't store its answer. */
let generation = 0;

/** The voices already read, or `null` before they are. */
export function readTimerVoices(): TimerVoiceOption[] | null {
  return voices;
}

/** The device's voices in the app's language, the phone's own locale first; `[]` where it has none. */
export function loadTimerVoices(): Promise<TimerVoiceOption[]> {
  if (voices) return Promise.resolve(voices);
  if (loading) return loading;
  const mine = generation;
  const read = Speech.getAvailableVoicesAsync()
    .then((found) => {
      const options = found.map((v) => ({ id: v.identifier, name: v.name, lang: v.language }));
      // Android lists most voices twice, on the phone (`-local`) and online (`-network`): keep the
      // online one only where the phone has no copy, so the list isn't twice as long (#3396
      // usability test). Automatic prefers the phone's copy anyway.
      const ids = new Set(options.map((v) => v.id));
      const offline = options.filter((v) => !/-network$/i.test(v.id) || !ids.has(v.id.replace(/-network$/i, '-local')));
      const listed = timerVoicesFor(offline, LANGUAGE, deviceLocale());
      if (listed.length > 0 && mine === generation) voices = listed;
      return listed;
    })
    .catch((err: unknown) => {
      console.warn('[timer] could not list voices', err);
      return [];
    })
    .finally(() => {
      if (loading === read) loading = null;
    });
  loading = read;
  return read;
}

/**
 * The voice the timer speaks with: the chosen one when this phone has it, else a male voice where
 * one is known, else `null`, the phone's default voice.
 */
export function timerVoice(available: readonly TimerVoiceOption[], chosen: string): TimerVoiceOption | null {
  return pickTimerVoice(available, chosen, LANGUAGE, deviceLocale());
}

/** A phase waiting for the end sound before it (#3082), so it doesn't talk over the bell. */
let pendingSpeech: ReturnType<typeof setTimeout> | null = null;

/** Stops anything being said or waiting to be, so a new phase never talks over the last. */
export function cancelSpeech(): void {
  if (pendingSpeech !== null) clearTimeout(pendingSpeech);
  pendingSpeech = null;
  Speech.stop().catch(() => undefined);
}

/**
 * Says `text` after `delaySeconds` (the end sound that leads into it, #3082), in the timer's voice
 * at the master volume, if the alert mode allows sound, after stopping whatever was being said.
 * Before the voices are read, the phone's default voice speaks.
 */
export function speak(
  text: string,
  behavior: Pick<TimerBehavior, 'alert' | 'volume' | 'voice'>,
  delaySeconds = 0,
): void {
  cancelSpeech();
  if (!text || !audible(behavior)) return;
  if (!voices) void loadTimerVoices();
  const say = () => {
    pendingSpeech = null;
    const voice = voices ? timerVoice(voices, behavior.voice.phone) : null;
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
  };
  if (delaySeconds > 0) pendingSpeech = setTimeout(say, delaySeconds * 1000);
  else say();
}

/** Forgets the voices read, and any read in flight. @internal For tests. */
export function resetTimerVoices(): void {
  generation += 1;
  voices = null;
  loading = null;
}
