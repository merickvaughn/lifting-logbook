// The timer's voice (#3396): which of the platform's voices says each phase. The owner asked for a
// male voice by default, but neither the Web Speech API nor Android's TextToSpeech says a voice's
// gender (https://webaudio.github.io/web-speech-api/#speechsynthesisvoice), so Automatic picks a
// voice whose name is known to be male, and otherwise leaves the platform's default voice.

/** One of the platform's voices, as both apps list them. */
export interface TimerVoiceOption {
  /** The platform's id: the browser's `voiceURI`, or expo-speech's `identifier`. */
  id: string;
  name: string;
  /** A BCP 47 tag, `en-US`; Android's voices use `en-us` or `en_US`, read the same. */
  lang: string;
}

/**
 * Names of male voices, as a whole word of the voice's name or id: Windows' and Edge's Microsoft
 * voices, Chrome's "Google UK English Male", Apple's voices, and the letter codes of Google's
 * Android voices (`en-us-x-iom-local`). A female voice must never match: "Female" doesn't, as
 * `male` is matched as a word.
 */
const MALE_VOICE_WORDS = [
  'male',
  // Microsoft, Windows and Edge (Edge's "Online (Natural)" voices).
  'david',
  'mark',
  'george',
  'guy',
  'andrew',
  'brian',
  'christopher',
  'eric',
  'roger',
  'steffan',
  'ryan',
  'thomas',
  'william',
  'liam',
  'connor',
  'mitchell',
  'prabhat',
  'davis',
  'jason',
  'tony',
  // Apple.
  'alex',
  'daniel',
  'fred',
  'tom',
  'aaron',
  'arthur',
  'gordon',
  'oliver',
  'rishi',
  'evan',
  'nathan',
  'reed',
  'ralph',
  'albert',
  'junior',
  'lee',
  // Google's Android voices, by their letter codes.
  'iol',
  'iom',
  'tpd',
  'gbb',
  'gbd',
  'rjs',
  'aub',
  'aud',
] as const;

const MALE_VOICE = new RegExp(`(?:^|[^a-z])(?:${MALE_VOICE_WORDS.join('|')})(?:$|[^a-z])`, 'i');

/** True when the voice's name or id is a known male voice. */
export function isKnownMaleVoice(voice: TimerVoiceOption): boolean {
  return MALE_VOICE.test(voice.name) || MALE_VOICE.test(voice.id);
}

/** The language part of a tag, lower case: `en` of `en-US`, `en_us` or `EN`. */
function primaryLanguage(tag: string): string {
  return tag.split(/[-_]/)[0]?.toLowerCase() ?? '';
}

/** The tag in one spelling, so `en_US` and `en-us` both read `en-us`. */
function sameTag(tag: string): string {
  return tag.replace(/_/g, '-').toLowerCase();
}

/**
 * The voices the picker lists: those for the app's language (`en`), sorted by name, the lifter's
 * own locale (`en-US`) first.
 */
export function timerVoicesFor(
  voices: readonly TimerVoiceOption[],
  language: string,
  locale = '',
): TimerVoiceOption[] {
  const lang = primaryLanguage(language);
  const own = sameTag(locale);
  return voices
    .filter((voice) => primaryLanguage(voice.lang) === lang)
    .sort((a, b) => {
      const mine = Number(sameTag(b.lang) === own) - Number(sameTag(a.lang) === own);
      return mine || a.name.localeCompare(b.name);
    });
}

/**
 * The voice to speak with: the chosen one when this device has it; else, for Automatic or a
 * choice the device lacks, a known male voice in the app's language, the lifter's own locale
 * first; else `null`, the platform's default voice.
 */
export function pickTimerVoice(
  voices: readonly TimerVoiceOption[],
  chosen: string,
  language: string,
  locale = '',
): TimerVoiceOption | null {
  const listed = timerVoicesFor(voices, language, locale);
  if (chosen) {
    const found = listed.find((voice) => voice.id === chosen);
    if (found) return found;
  }
  return listed.find(isKnownMaleVoice) ?? null;
}
