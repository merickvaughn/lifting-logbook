import { cancelSpeech, speak, supportsSpeech, willSpeak } from '../timerSpeech';

/** A stand-in for the Web Speech API, which jsdom doesn't implement. */
let said: { text: string; volume: number }[];
let cancel: jest.Mock;

class FakeUtterance {
  volume = 1;
  constructor(public text: string) {}
}

function installSpeech() {
  said = [];
  cancel = jest.fn();
  Object.defineProperty(window, 'speechSynthesis', {
    configurable: true,
    value: { speak: (u: FakeUtterance) => said.push({ text: u.text, volume: u.volume }), cancel },
  });
  Object.defineProperty(window, 'SpeechSynthesisUtterance', { configurable: true, value: FakeUtterance });
}

afterEach(() => {
  cancelSpeech();
  delete (window as { speechSynthesis?: unknown }).speechSynthesis;
  delete (window as { SpeechSynthesisUtterance?: unknown }).SpeechSynthesisUtterance;
  jest.useRealTimers();
});

describe('speak (#2712)', () => {
  it('says the words at the master volume', () => {
    installSpeech();
    expect(supportsSpeech()).toBe(true);
    expect(speak('Rest, 2 minutes', { alert: 'Both', volume: 60 })).toBe(true);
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
    expect(speak('Rest', { alert: 'Both', volume: 0 })).toBe(false);
    expect(speak('Rest', { alert: 'Vibrate', volume: 100 })).toBe(false);
    expect(speak('Rest', { alert: 'Silent', volume: 100 })).toBe(false);
    expect(said).toHaveLength(0);
    expect(willSpeak({ speak: true, alert: 'Silent', volume: 100 })).toBe(false);
    expect(willSpeak({ speak: true, alert: 'Both', volume: 0 })).toBe(false);
    expect(willSpeak({ speak: false, alert: 'Both', volume: 100 })).toBe(false);
    expect(willSpeak({ speak: true, alert: 'Both', volume: 100 })).toBe(true);
  });

  it('reports it can’t speak, without throwing, where the browser has no voice', () => {
    expect(supportsSpeech()).toBe(false);
    expect(willSpeak({ speak: true, alert: 'Both', volume: 100 })).toBe(false);
    expect(speak('Rest', { alert: 'Both', volume: 100 })).toBe(false);
    expect(() => cancelSpeech()).not.toThrow();
  });

  it('keeps the tick going when the browser refuses to speak', () => {
    installSpeech();
    Object.defineProperty(window, 'speechSynthesis', {
      configurable: true,
      value: {
        speak: () => {
          throw new Error('not allowed');
        },
        cancel,
      },
    });
    expect(() => speak('Rest', { alert: 'Both', volume: 100 })).not.toThrow();
  });
});
