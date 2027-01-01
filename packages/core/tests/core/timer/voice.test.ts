import { isKnownMaleVoice, pickTimerVoice, timerVoicesFor, type TimerVoiceOption } from '@src/core';

// Voice lists as each browser reports them from `speechSynthesis.getVoices()` (name, voiceURI,
// lang), English and one other language each, in the browser's own order.
const voice = (name: string, lang: string, id = name): TimerVoiceOption => ({ id, name, lang });

const CHROME_WINDOWS = [
  voice('Microsoft Zira - English (United States)', 'en-US'),
  voice('Microsoft David - English (United States)', 'en-US'),
  voice('Microsoft Mark - English (United States)', 'en-US'),
  voice('Google Deutsch', 'de-DE'),
  voice('Google US English', 'en-US'),
  voice('Google UK English Female', 'en-GB'),
  voice('Google UK English Male', 'en-GB'),
];

// Edge lists Windows' installed voices and its own online ("Online (Natural)") voices, which
// need the internet (`localService` false).
const online = (name: string, lang: string): TimerVoiceOption => ({ id: name, name, lang, local: false });
const EDGE = [
  voice('Microsoft David - English (United States)', 'en-US'),
  voice('Microsoft Mark - English (United States)', 'en-US'),
  voice('Microsoft Zira - English (United States)', 'en-US'),
  online('Microsoft Andrew Online (Natural) - English (United States)', 'en-US'),
  online('Microsoft Aria Online (Natural) - English (United States)', 'en-US'),
  online('Microsoft Jenny Online (Natural) - English (United States)', 'en-US'),
  online('Microsoft Guy Online (Natural) - English (United States)', 'en-US'),
  online('Microsoft Libby Online (Natural) - English (United Kingdom)', 'en-GB'),
  online('Microsoft Sonia Online (Natural) - English (United Kingdom)', 'en-GB'),
  online('Microsoft Ryan Online (Natural) - English (United Kingdom)', 'en-GB'),
  online('Microsoft Katja Online (Natural) - German (Germany)', 'de-DE'),
];

// Chrome on Android names each voice by its language only, so no voice can be told male.
const CHROME_ANDROID = [
  voice('English United States', 'en-US'),
  voice('English United Kingdom', 'en-GB'),
  voice('English India', 'en-IN'),
  voice('Deutsch Deutschland', 'de-DE'),
];

// Android's own TextToSpeech, as expo-speech lists it on the phone: Google's voices by letter code.
const ANDROID_TTS = [
  voice('en-us-x-sfg-local', 'en-US'),
  voice('en-us-x-iob-network', 'en-US'),
  voice('en-us-x-iom-local', 'en-US'),
  voice('en-us-x-tpf-local', 'en-US'),
  voice('en-gb-x-gba-local', 'en-GB'),
  voice('en-gb-x-rjs-local', 'en-GB'),
  voice('de-de-x-deb-local', 'de-DE'),
];

describe('pickTimerVoice (#3396)', () => {
  // spec: requirement-337
  it('picks a male voice in the lifter’s own locale in Chrome on Windows', () => {
    expect(pickTimerVoice(CHROME_WINDOWS, '', 'en', 'en-US')?.name).toBe('Microsoft David - English (United States)');
  });

  it('picks an installed male voice in Edge over its online ones, which a gym’s signal may not reach', () => {
    expect(pickTimerVoice(EDGE, '', 'en', 'en-US')?.name).toBe('Microsoft David - English (United States)');
    // Edge's only British male voice is online, so an installed American one speaks instead.
    expect(pickTimerVoice(EDGE, '', 'en', 'en-GB')?.name).toBe('Microsoft David - English (United States)');
    // With no installed male voice, an online one is still picked over the default.
    const onlineOnly = EDGE.filter((v) => v.local === false || /Zira/.test(v.name));
    expect(pickTimerVoice(onlineOnly, '', 'en', 'en-US')?.name).toBe('Microsoft Andrew Online (Natural) - English (United States)');
  });

  it('leaves the browser’s default voice in Chrome on Android, which names no voice male', () => {
    expect(pickTimerVoice(CHROME_ANDROID, '', 'en', 'en-US')).toBeNull();
  });

  it('picks a male Google voice on the phone, whose locale is spelt `en_US`', () => {
    expect(pickTimerVoice(ANDROID_TTS, '', 'en', 'en_US')?.id).toBe('en-us-x-iom-local');
    expect(pickTimerVoice(ANDROID_TTS, '', 'en', 'en-GB')?.id).toBe('en-gb-x-rjs-local');
  });

  it('picks a male voice on the phone over one that needs the internet, whatever the names’ order', () => {
    const online = [voice('en-us-x-iol-network', 'en-US'), voice('en-us-x-iom-local', 'en-US'), voice('en-us-x-sfg-local', 'en-US')];
    expect(pickTimerVoice(online, '', 'en', 'en-US')?.id).toBe('en-us-x-iom-local');
    // With only an online male voice, it is still the pick over the default.
    expect(pickTimerVoice([voice('en-us-x-iom-network', 'en-US'), voice('en-us-x-sfg-local', 'en-US')], '', 'en')?.id).toBe(
      'en-us-x-iom-network',
    );
  });

  it('uses the chosen voice when the device has it, and Automatic when it doesn’t', () => {
    expect(pickTimerVoice(EDGE, 'Microsoft Aria Online (Natural) - English (United States)', 'en', 'en-US')?.name).toBe(
      'Microsoft Aria Online (Natural) - English (United States)',
    );
    // Chosen on another computer: this one speaks with its own male voice rather than none.
    expect(pickTimerVoice(CHROME_WINDOWS, 'Microsoft Guy Online (Natural) - English (United States)', 'en', 'en-US')?.name).toBe(
      'Microsoft David - English (United States)',
    );
  });

  it('never picks a voice in another language, even a chosen one', () => {
    expect(pickTimerVoice(CHROME_WINDOWS, 'Google Deutsch', 'en', 'en-US')?.name).toBe(
      'Microsoft David - English (United States)',
    );
    expect(pickTimerVoice([voice('Google Deutsch', 'de-DE')], '', 'en')).toBeNull();
  });
});

describe('isKnownMaleVoice', () => {
  it('tells no female voice male, “Female” included', () => {
    const female = [...CHROME_WINDOWS, ...EDGE, ...CHROME_ANDROID, ...ANDROID_TTS].filter(
      (v) => /Zira|Google US English|Female|Aria|Jenny|Michelle|Libby|Sonia|Katja|sfg|iob|tpf|gba/.test(v.name),
    );
    expect(female.length).toBeGreaterThan(10);
    for (const v of female) expect(isKnownMaleVoice(v)).toBe(false);
  });
});

describe('timerVoicesFor', () => {
  it('lists the app’s language only, the lifter’s own locale first, by name', () => {
    expect(timerVoicesFor(CHROME_WINDOWS, 'en', 'en-GB').map((v) => v.name)).toEqual([
      'Google UK English Female',
      'Google UK English Male',
      'Google US English',
      'Microsoft David - English (United States)',
      'Microsoft Mark - English (United States)',
      'Microsoft Zira - English (United States)',
    ]);
  });
});
