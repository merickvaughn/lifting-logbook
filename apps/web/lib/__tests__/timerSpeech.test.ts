import { cancelSpeech, onVoicesChanged, speak, supportsSpeech, timerVoices, willSpeak } from '../timerSpeech';

/** No voice chosen: Automatic. */
const AUTO = { web: '', phone: '' };

/** A stand-in for the Web Speech API, which jsdom doesn't implement. */
let said: { text: string; volume: number; voice?: string }[];
let cancel: jest.Mock;
let voices: FakeVoice[];

interface FakeVoice {
  name: string;
  voiceURI: string;
  lang: string;
}

const fakeVoice = (name: string, lang = 'en-US'): FakeVoice => ({ name, voiceURI: name, lang });

class FakeUtterance {
  volume = 1;
  voice: FakeVoice | null = null;
  lang = '';
  constructor(public text: string) {}
}

function installSpeech(installedVoices = [fakeVoice('English')]) {
  said = [];
  cancel = jest.fn();
  voices = installedVoices;
  Object.defineProperty(window, 'speechSynthesis', {
    configurable: true,
    value: Object.assign(new EventTarget(), {
      speak: (u: FakeUtterance) =>
        said.push({ text: u.text, volume: u.volume, ...(u.voice ? { voice: u.voice.name } : {}) }),
      cancel,
      getVoices: () => voices,
    }),
  });
  Object.defineProperty(window, 'SpeechSynthesisUtterance', { configurable: true, value: FakeUtterance });
}

/** `navigator.userActivation`, which jsdom lacks: whether the lifter has tapped the page. */
function setActivated(hasBeenActive: boolean | undefined) {
  if (hasBeenActive === undefined) delete (navigator as { userActivation?: unknown }).userActivation;
  else Object.defineProperty(navigator, 'userActivation', { configurable: true, value: { hasBeenActive } });
}

const ON = { speak: true, alert: 'Both', volume: 100 } as const;

afterEach(() => {
  cancelSpeech();
  delete (window as { speechSynthesis?: unknown }).speechSynthesis;
  delete (window as { SpeechSynthesisUtterance?: unknown }).SpeechSynthesisUtterance;
  setActivated(undefined);
  jest.useRealTimers();
});

describe('speak (#2712)', () => {
  it('says the words at the master volume', () => {
    installSpeech();
    speak('Rest, 2 minutes', { alert: 'Both', volume: 60, voice: AUTO });
    expect(said).toEqual([{ text: 'Rest, 2 minutes', volume: 0.6 }]);
  });

  it('waits for the beep before speaking', () => {
    jest.useFakeTimers();
    installSpeech();
    speak('Set 2', { alert: 'Beep', volume: 100, voice: AUTO }, 1.2);
    expect(said).toHaveLength(0);
    jest.advanceTimersByTime(1200);
    expect(said.map((s) => s.text)).toEqual(['Set 2']);
  });

  it('stops the last phase’s words, said or waiting, before a new one', () => {
    jest.useFakeTimers();
    installSpeech();
    speak('Rest', { alert: 'Both', volume: 100, voice: AUTO }, 1);
    speak('Set 2', { alert: 'Both', volume: 100, voice: AUTO });
    jest.advanceTimersByTime(2000);
    expect(said.map((s) => s.text)).toEqual(['Set 2']);
    expect(cancel).toHaveBeenCalledTimes(2);
  });

  it('says nothing at volume 0, or when the alert mode is Vibrate or Silent', () => {
    installSpeech();
    speak('Rest', { alert: 'Both', volume: 0, voice: AUTO });
    speak('Rest', { alert: 'Vibrate', volume: 100, voice: AUTO });
    speak('Rest', { alert: 'Silent', volume: 100, voice: AUTO });
    expect(said).toHaveLength(0);
  });

  it('keeps the tick going when the browser refuses to speak', () => {
    installSpeech();
    (window.speechSynthesis as unknown as { speak: () => void }).speak = () => {
      throw new Error('not allowed');
    };
    expect(() => speak('Rest', { alert: 'Both', volume: 100, voice: AUTO })).not.toThrow();
  });
});

describe('the timer’s voice (#3396)', () => {
  const WINDOWS = [
    fakeVoice('Microsoft Zira - English (United States)'),
    fakeVoice('Microsoft David - English (United States)'),
    fakeVoice('Google Deutsch', 'de-DE'),
    fakeVoice('Google UK English Female', 'en-GB'),
  ];

  // spec: requirement-337
  it('speaks in a male voice when none is chosen and the browser has one', () => {
    installSpeech(WINDOWS);
    speak('Rest', { alert: 'Both', volume: 100, voice: AUTO });
    expect(said[0]?.voice).toBe('Microsoft David - English (United States)');
  });

  it('speaks in the chosen voice', () => {
    installSpeech(WINDOWS);
    speak('Rest', { alert: 'Both', volume: 100, voice: { web: 'Microsoft Zira - English (United States)', phone: '' } });
    expect(said[0]?.voice).toBe('Microsoft Zira - English (United States)');
  });

  it('leaves the browser’s default voice when no voice can be told male', () => {
    installSpeech([fakeVoice('English United States'), fakeVoice('English United Kingdom', 'en-GB')]);
    speak('Rest', { alert: 'Both', volume: 100, voice: AUTO });
    expect(said).toEqual([{ text: 'Rest', volume: 1 }]);
  });

  it('lists the voices in the page’s language for the picker', () => {
    installSpeech(WINDOWS);
    expect(timerVoices().map((v) => v.name)).not.toContain('Google Deutsch');
    expect(timerVoices()).toHaveLength(3);
  });
});

describe('willSpeak (#2712)', () => {
  it('is true with the setting on, a voice, a tap on the page and sound allowed', () => {
    installSpeech();
    setActivated(true);
    expect(willSpeak(ON)).toBe(true);
  });

  it('is false when the setting, the alert mode or the volume keeps the timer quiet', () => {
    installSpeech();
    setActivated(true);
    expect(willSpeak({ ...ON, speak: false })).toBe(false);
    expect(willSpeak({ ...ON, alert: 'Silent' })).toBe(false);
    expect(willSpeak({ ...ON, alert: 'Vibrate' })).toBe(false);
    expect(willSpeak({ ...ON, volume: 0 })).toBe(false);
  });

  // A phone with no voice data installed has the API but says nothing (seen on the Android
  // emulator's Chrome 133), so the beep must play.
  it('is false where the browser has the API but no voice', () => {
    installSpeech([]);
    setActivated(true);
    expect(supportsSpeech()).toBe(false);
    expect(willSpeak(ON)).toBe(false);
  });

  // Chrome refuses to speak before the lifter has tapped the page, as after a reload that
  // restored a run, and reports it only as an error event on the utterance.
  it('is false before the lifter has tapped the page', () => {
    installSpeech();
    setActivated(false);
    expect(willSpeak(ON)).toBe(false);
  });

  it('is false, without throwing, where the browser has no speech at all', () => {
    expect(supportsSpeech()).toBe(false);
    expect(willSpeak(ON)).toBe(false);
    expect(() => speak('Rest', { alert: 'Both', volume: 100, voice: AUTO })).not.toThrow();
    expect(() => cancelSpeech()).not.toThrow();
  });
});

describe('onVoicesChanged (#2712)', () => {
  it('tells the caller when the browser’s voices load, until unsubscribed', () => {
    installSpeech([]);
    const listener = jest.fn();
    const stop = onVoicesChanged(listener);
    voices = [fakeVoice('English')];
    window.speechSynthesis.dispatchEvent(new Event('voiceschanged'));
    expect(listener).toHaveBeenCalledTimes(1);
    expect(supportsSpeech()).toBe(true);
    stop();
    window.speechSynthesis.dispatchEvent(new Event('voiceschanged'));
    expect(listener).toHaveBeenCalledTimes(1);
  });
});
