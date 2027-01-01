/**
 * A stand-in for expo-speech, whose real module needs Android's TextToSpeech (#3396): `speak` and
 * `stop` are spies, and the device's voices are whatever `setVoices` last gave, Android's Google
 * voices by default. `resetSpeech()` clears both.
 */
import type { Voice } from 'expo-speech';

const GOOGLE_VOICES: Voice[] = [
  { identifier: 'en-us-x-sfg-local', name: 'en-us-x-sfg-local', language: 'en-US', quality: 'Enhanced' as Voice['quality'] },
  { identifier: 'en-us-x-iom-local', name: 'en-us-x-iom-local', language: 'en-US', quality: 'Enhanced' as Voice['quality'] },
  { identifier: 'de-de-x-deb-local', name: 'de-de-x-deb-local', language: 'de-DE', quality: 'Enhanced' as Voice['quality'] },
];

let voices = GOOGLE_VOICES;

export const speak = jest.fn();
export const stop = jest.fn(() => Promise.resolve());
export const getAvailableVoicesAsync = jest.fn(() => Promise.resolve(voices));

export function setVoices(next: Voice[]) {
  voices = next;
}

export function resetSpeech() {
  voices = GOOGLE_VOICES;
  speak.mockClear();
  stop.mockClear();
  getAvailableVoicesAsync.mockClear();
}
