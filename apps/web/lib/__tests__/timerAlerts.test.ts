import { TIMER_SOUNDS } from '@lifting-logbook/core';
import type { TimerBehavior } from '@lifting-logbook/core';

/**
 * A stand-in for Web Audio, which jsdom doesn't implement. It records every
 * oscillator and gain node a cue creates, so a test can read what would have played.
 */
interface FakeOscillator {
  type: string;
  frequency: { value: number };
  connect: jest.Mock;
  start: jest.Mock;
  stop: jest.Mock;
}

interface FakeGain {
  gain: {
    value: number;
    setValueAtTime: jest.Mock;
    exponentialRampToValueAtTime: jest.Mock;
    cancelScheduledValues: jest.Mock;
  };
  connect: jest.Mock;
}

let oscillators: FakeOscillator[];
let gains: FakeGain[];

/** The contexts the module made in this test, so a test can move their clocks. */
let contexts: FakeAudioContext[] = [];

class FakeAudioContext {
  constructor() {
    contexts.push(this);
  }
  state = 'running';
  currentTime = 0;
  destination = {};
  resume = jest.fn(async () => undefined);
  createOscillator(): FakeOscillator {
    const oscillator = {
      type: '',
      frequency: { value: 0 },
      connect: jest.fn(),
      start: jest.fn(),
      stop: jest.fn(),
    };
    oscillators.push(oscillator);
    return oscillator;
  }
  createGain(): FakeGain {
    const gain = {
      gain: {
        value: 0.5,
        setValueAtTime: jest.fn(),
        exponentialRampToValueAtTime: jest.fn(),
        cancelScheduledValues: jest.fn(),
      },
      connect: jest.fn(),
    };
    gains.push(gain);
    return gain;
  }
}

const BEHAVIOR: Pick<TimerBehavior, 'alert' | 'volume' | 'audioSession'> = {
  alert: 'Both',
  volume: 100,
  audioSession: 'mix',
};

/** A fresh copy of the module, since it caches its AudioContext. */
function load(): typeof import('../timerAlerts') {
  let mod: typeof import('../timerAlerts') | undefined;
  jest.isolateModules(() => {
    mod = jest.requireActual<typeof import('../timerAlerts')>('../timerAlerts');
  });
  if (!mod) throw new Error('timerAlerts did not load');
  return mod;
}

/** The highest gain each node ramps up to. */
function peaks(): number[] {
  return gains.map((node) =>
    Math.max(...node.gain.exponentialRampToValueAtTime.mock.calls.map(([value]) => value)),
  );
}

beforeEach(() => {
  oscillators = [];
  gains = [];
  contexts = [];
  Object.defineProperty(window, 'AudioContext', {
    configurable: true,
    writable: true,
    value: FakeAudioContext,
  });
});

afterEach(() => {
  delete (navigator as { audioSession?: unknown }).audioSession;
});

describe('playSound', () => {
  it.each(TIMER_SOUNDS.filter((sound) => sound !== 'none'))('plays %s', (sound) => {
    load().playSound(sound, BEHAVIOR);
    expect(oscillators.length).toBeGreaterThan(0);
    for (const oscillator of oscillators) expect(oscillator.start).toHaveBeenCalled();
  });

  it('keeps every sound below clipping at full volume', () => {
    for (const sound of TIMER_SOUNDS) {
      gains = [];
      load().playSound(sound, BEHAVIOR);
      // Tones sounding at the same moment add up, so their peaks together must stay
      // below 1. A node sounds from its first scheduled value to its last ramp.
      const spans = gains.map((node, i) => ({
        start: node.gain.setValueAtTime.mock.calls[0][1] as number,
        end: node.gain.exponentialRampToValueAtTime.mock.calls.at(-1)[1] as number,
        peak: peaks()[i] ?? 0,
      }));
      for (const { start } of spans) {
        const sounding = spans.filter((span) => span.start <= start && start < span.end);
        expect(sounding.reduce((sum, span) => sum + span.peak, 0)).toBeLessThanOrEqual(1);
      }
    }
  });

  it('plays nothing for none', () => {
    load().playSound('none', BEHAVIOR);
    expect(oscillators).toHaveLength(0);
  });

  it('scales every tone by the volume', () => {
    load().playSound('beep', BEHAVIOR);
    load().playSound('beep', { ...BEHAVIOR, volume: 50 });
    expect(peaks()).toEqual([0.9, 0.45]);
  });

  // Phone speakers play the cues quietly, so each one comes close to full scale (#2712).
  it('plays every sound near full scale at full volume', () => {
    for (const sound of TIMER_SOUNDS.filter((cue) => cue !== 'none')) {
      gains = [];
      load().playSound(sound, BEHAVIOR);
      const spans = gains.map((node, i) => ({
        start: node.gain.setValueAtTime.mock.calls[0][1] as number,
        end: node.gain.exponentialRampToValueAtTime.mock.calls.at(-1)[1] as number,
        peak: peaks()[i] ?? 0,
      }));
      const loudest = Math.max(
        ...spans.map(({ start }) =>
          spans.filter((span) => span.start <= start && start < span.end).reduce((sum, span) => sum + span.peak, 0),
        ),
      );
      expect([sound, loudest >= 0.8]).toEqual([sound, true]);
    }
  });

  // A phone's speaker is loudest from 1.5 to 3 kHz (#2712). The shipped set-end sounds (the bells),
  // the countdown tick and the Start tone sit there; a bell's faint upper partials may not.
  it.each(['bell', 'bell-2', 'bell-3', 'tick', 'start', 'beep', 'double-beep', 'chime'] as const)(
    'pitches %s where a phone speaker is loudest',
    (sound) => {
      load().playSound(sound, BEHAVIOR);
      // Each oscillator feeds the gain created with it, so the two lists line up.
      const carried = oscillators.map((oscillator) => oscillator.frequency.value).filter((_, i) => (peaks()[i] ?? 0) >= 0.1);
      expect(carried.length).toBeGreaterThan(0);
      for (const hz of carried) {
        expect(hz).toBeGreaterThanOrEqual(1500);
        expect(hz).toBeLessThanOrEqual(3000);
      }
    },
  );

  // Each cue alone stays below 1, but two at once (a double-tapped Preview, a tap on Start while
  // the bell rings) would add up past it and clip, so a new cue fades out the last (#2712).
  it('fades out a cue still sounding when the next one starts, so the two never stack', () => {
    const { playSound } = load();
    playSound('bell-2', BEHAVIOR);
    const first = { gains: [...gains], oscillators: [...oscillators] };
    playSound('bell-2', BEHAVIOR);

    for (const node of first.gains) {
      expect(node.gain.cancelScheduledValues).toHaveBeenCalled();
      expect(node.gain.exponentialRampToValueAtTime).toHaveBeenLastCalledWith(0.0001, expect.any(Number));
    }
    for (const oscillator of first.oscillators) expect(oscillator.stop).toHaveBeenCalledTimes(2);
    // The new cue's own tones are left to ring.
    for (const node of gains.slice(first.gains.length)) expect(node.gain.cancelScheduledValues).not.toHaveBeenCalled();
  });

  // One stale node refusing the fade must not silence every later cue (review round 2).
  it('plays the next cue when a tone from the last one refuses to fade, and never tries it again', () => {
    const { playSound } = load();
    playSound('double-beep', BEHAVIOR);
    const [stale, other] = oscillators;
    const otherGain = gains[1];
    stale.stop.mockImplementation(() => {
      throw new Error('InvalidStateError');
    });

    const before = oscillators.length;
    playSound('tick', BEHAVIOR);
    // The other tone of the same cue still fades.
    expect(otherGain.gain.cancelScheduledValues).toHaveBeenCalled();
    expect(other.stop).toHaveBeenCalledTimes(2);
    // And the new cue plays.
    expect(oscillators.length).toBeGreaterThan(before);
    expect(oscillators.at(-1)?.start).toHaveBeenCalled();

    playSound('tick', BEHAVIOR);
    // Twice: its own scheduled stop, then the failed fade. Not again for the third cue.
    expect(stale.stop).toHaveBeenCalledTimes(2);
  });

  it('leaves alone the tones of a cue that has already finished', () => {
    const { playSound } = load();
    playSound('tick', BEHAVIOR);
    const done = gains[0];
    for (const ctx of contexts) ctx.currentTime = 5; // long after the tick's 0.09 s
    playSound('tick', BEHAVIOR);
    expect(done.gain.cancelScheduledValues).not.toHaveBeenCalled();
  });

  it('says how long a cue sounds', () => {
    const { cueSeconds } = load();
    expect(cueSeconds('none')).toBe(0);
    expect(cueSeconds('beep')).toBeCloseTo(0.4);
    // A bell struck twice rings out after the second strike.
    expect(cueSeconds('bell-2')).toBeCloseTo(0.4 + 1.6);
  });

  it('plays nothing at volume 0, or when the alert mode is Vibrate or Silent', () => {
    const { playSound } = load();
    playSound('bell', { ...BEHAVIOR, volume: 0 });
    playSound('bell', { ...BEHAVIOR, alert: 'Vibrate' });
    playSound('bell', { ...BEHAVIOR, alert: 'Silent' });
    expect(oscillators).toHaveLength(0);
  });

  it('still resumes a suspended context at volume 0, so the Start tap unlocks audio', () => {
    const resumes: jest.Mock[] = [];
    class SuspendedAudioContext extends FakeAudioContext {
      state = 'suspended';
      constructor() {
        super();
        resumes.push(this.resume);
      }
    }
    Object.defineProperty(window, 'AudioContext', {
      configurable: true,
      writable: true,
      value: SuspendedAudioContext,
    });

    load().playSound('start', { ...BEHAVIOR, volume: 0 });

    expect(resumes).toHaveLength(1);
    expect(resumes[0]).toHaveBeenCalled();
    expect(oscillators).toHaveLength(0);
  });

  it('plays nothing, without throwing, where Web Audio is missing', () => {
    Object.defineProperty(window, 'AudioContext', { configurable: true, value: undefined });
    expect(() => load().playSound('bell', BEHAVIOR)).not.toThrow();
    expect(oscillators).toHaveLength(0);
  });
});

describe('audio session', () => {
  it.each([
    ['mix', 'ambient'],
    ['duck', 'transient'],
    ['through', 'playback'],
  ] as const)('maps %s to navigator.audioSession.type %s before playing', (mode, type) => {
    const session = { type: 'auto' };
    Object.defineProperty(navigator, 'audioSession', { configurable: true, value: session });

    const alerts = load();
    expect(alerts.supportsAudioSession()).toBe(true);
    alerts.playSound('beep', { ...BEHAVIOR, audioSession: mode });

    expect(session.type).toBe(type);
  });

  it('is skipped where the browser has no audioSession', () => {
    const alerts = load();
    expect(alerts.supportsAudioSession()).toBe(false);
    expect(() => alerts.playSound('beep', { ...BEHAVIOR, audioSession: 'through' })).not.toThrow();
    expect(oscillators.length).toBeGreaterThan(0);
  });

  // `playSound` runs inside the timer's tick, so a throw here would stop the timer.
  it('still plays when the browser refuses the session type', () => {
    const session = {};
    Object.defineProperty(session, 'type', {
      get: () => 'auto',
      set: () => {
        throw new TypeError('unsupported audio session type');
      },
    });
    Object.defineProperty(navigator, 'audioSession', { configurable: true, value: session });

    expect(() => load().playSound('beep', { ...BEHAVIOR, audioSession: 'through' })).not.toThrow();
    expect(oscillators.length).toBeGreaterThan(0);
  });
});
