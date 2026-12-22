import { cancelSpeech, onVoicesChanged, speak, supportsSpeech, willSpeak } from '../timerSpeech';

/** A stand-in for the Web Speech API, which jsdom doesn't implement. */
let said: { text: string; volume: number }[];
let cancel: jest.Mock;
let voices: { name: string }[];

class FakeUtterance {
  volume = 1;
  constructor(public text: string) {}
}

function installSpeech(installedVoices = [{ name: 'English' }]) {
  said = [];
  cancel = jest.fn();
  voices = installedVoices;
  Object.defineProperty(window, 'speechSynthesis', {
    configurable: true,
    value: Object.assign(new EventTarget(), {
      speak: (u: FakeUtterance) => said.push({ text: u.text, volume: u.volume }),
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
    speak('Rest, 2 minutes', { alert: 'Both', volume: 60 });
    expect(said).toEqual([{ text: 'Rest, 2 minutes', volume: 0.6 }]);
  });

  it('waits for the beep before speaking', () => {
    jest.useFakeTimers();
    installSpeech();
    speak('Set 2', { alert: 'Beep', volume: 100 }, 1.2);
    expect(said).toHaveLength(0);
    jest.advanceTimersByTime(1200);
    expect(said.map((s) => s.text)).toEqual(['Set 2']);
  });

  it('stops the last phase’s words, said or waiting, before a new one', () => {
    jest.useFakeTimers();
    installSpeech();
    speak('Rest', { alert: 'Both', volume: 100 }, 1);
    speak('Set 2', { alert: 'Both', volume: 100 });
    jest.advanceTimersByTime(2000);
    expect(said.map((s) => s.text)).toEqual(['Set 2']);
    expect(cancel).toHaveBeenCalledTimes(2);
  });

  it('says nothing at volume 0, or when the alert mode is Vibrate or Silent', () => {
    installSpeech();
    speak('Rest', { alert: 'Both', volume: 0 });
    speak('Rest', { alert: 'Vibrate', volume: 100 });
    speak('Rest', { alert: 'Silent', volume: 100 });
    expect(said).toHaveLength(0);
  });

  it('keeps the tick going when the browser refuses to speak', () => {
    installSpeech();
    (window.speechSynthesis as unknown as { speak: () => void }).speak = () => {
      throw new Error('not allowed');
    };
    expect(() => speak('Rest', { alert: 'Both', volume: 100 })).not.toThrow();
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
    expect(() => speak('Rest', { alert: 'Both', volume: 100 })).not.toThrow();
    expect(() => cancelSpeech()).not.toThrow();
  });
});

describe('onVoicesChanged (#2712)', () => {
  it('tells the caller when the browser’s voices load, until unsubscribed', () => {
    installSpeech([]);
    const listener = jest.fn();
    const stop = onVoicesChanged(listener);
    voices = [{ name: 'English' }];
    window.speechSynthesis.dispatchEvent(new Event('voiceschanged'));
    expect(listener).toHaveBeenCalledTimes(1);
    expect(supportsSpeech()).toBe(true);
    stop();
    window.speechSynthesis.dispatchEvent(new Event('voiceschanged'));
    expect(listener).toHaveBeenCalledTimes(1);
  });
});
