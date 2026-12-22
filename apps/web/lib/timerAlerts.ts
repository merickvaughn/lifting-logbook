// Browser-API wrappers for the rest timer's end-of-phase alerts and screen wake lock.
//
// Every one of these is optional by nature: audio needs a user gesture and can be
// refused, vibration is a no-op on desktop, and wake lock is unsupported in several
// browsers and revoked whenever the page hides. So each wrapper is feature-detected
// and fails silently — a lifter whose browser refuses a wake lock should still get a
// working countdown, not an error surface.
//
// Failures are NOT routed through logClientError: that helper is scoped to API
// mutation failures and beacons every call, and a denied permission is a normal
// browser condition rather than a production incident. Same rationale as
// workoutDraftStorage.ts and timerSettings.ts.

import type {
  TimerAlertMode,
  TimerAudioSession,
  TimerBehavior,
  TimerCue,
  TimerWakeLock,
} from '@lifting-logbook/core';

type AudioContextCtor = typeof AudioContext;

interface WebkitWindow {
  webkitAudioContext?: AudioContextCtor;
}

let audioContext: AudioContext | null = null;

function resolveAudioContextCtor(): AudioContextCtor | null {
  if (typeof window === 'undefined') return null;
  if (typeof window.AudioContext !== 'undefined') return window.AudioContext;
  // Safari < 14.1 still exposes only the prefixed constructor.
  const webkit = (window as unknown as WebkitWindow).webkitAudioContext;
  return webkit ?? null;
}

/**
 * Lazily creates the shared AudioContext.
 *
 * Must first be called from inside a user gesture — browsers start a context
 * created outside one in the `suspended` state, and a suspended context plays
 * nothing. The Start button calls {@link playSound} for exactly this reason.
 */
function getAudioContext(): AudioContext | null {
  if (audioContext) return audioContext;
  const Ctor = resolveAudioContextCtor();
  if (!Ctor) return null;
  try {
    audioContext = new Ctor();
    return audioContext;
  } catch {
    return null;
  }
}

/** True when the mode calls for an audible alert. */
function wantsBeep(mode: TimerAlertMode): boolean {
  return mode === 'Both' || mode === 'Beep';
}

/** True when the mode calls for haptics. */
function wantsBuzz(mode: TimerAlertMode): boolean {
  return mode === 'Both' || mode === 'Vibrate';
}

// ---------------------------------------------------------------------------
// Sounds (#1584)
// ---------------------------------------------------------------------------

/**
 * One oscillator. `at` and `dur` are seconds from the cue's start; `peak` is the gain
 * at volume 100. A tone rings down from its peak over `dur`, like a struck bell,
 * unless it sets `hold`, which keeps it at its peak and then releases, like a buzzer.
 */
interface Tone {
  hz: number;
  at: number;
  dur: number;
  peak: number;
  wave?: OscillatorType;
  hold?: true;
}

/**
 * A bell's partials: a fundamental plus the inharmonic overtones (×2, ×2.76, ×5.4)
 * that make a struck metal bar sound like a bell rather than a beep. The upper
 * partials die away faster, as they do on a real bell.
 *
 * Pitched where a phone's small speaker is loudest, 1.5 to 3 kHz (#2712): the fundamental and
 * its octave carry the sound, and the two upper partials, out of that range, stay faint.
 */
const BELL_HZ = 1500;

/** Seconds between the strikes of a Bell ×2 or ×3. */
const BELL_GAP = 0.4;

/**
 * A bell struck `count` times. Each strike but the last is damped when the next one
 * lands, as a hand on the bell would, so strikes never ring over each other; the last
 * rings out in full.
 */
function bellStrikes(count: number): Tone[] {
  const tones: Tone[] = [];
  for (let strike = 0; strike < count; strike++) {
    const at = strike * BELL_GAP;
    const ringOut = strike === count - 1;
    const partials: [ratio: number, peak: number, dur: number][] = [
      [1, 0.55, 1.6],
      [2, 0.28, 1.2],
      [2.76, 0.08, 0.8],
      [5.4, 0.04, 0.4],
    ];
    for (const [ratio, peak, dur] of partials) {
      tones.push({ hz: BELL_HZ * ratio, at, dur: ringOut ? dur : Math.min(dur, BELL_GAP), peak });
    }
  }
  return tones;
}

/** A referee-style trill: two pitches alternating every 70 ms. */
const whistleNote = (i: number): Tone => ({
  hz: i % 2 === 0 ? 2600 : 3000,
  at: i * 0.07,
  dur: 0.07,
  peak: 0.9,
  hold: true,
});

/**
 * How each cue is built. At volume 100 the peaks of one cue's simultaneous tones add up to
 * between 0.8 and 1 (#2712): near full scale, so a phone's speaker plays them as loud as it can,
 * and never over 1, so nothing clips. The tones a lifter hears most, the bells, the tick and the
 * start, sit between 1.5 and 3 kHz, where a phone's speaker is loudest. `beep` and `tick` are the
 * timer's original set-end and countdown tones, raised an octave or so.
 */
const RECIPES: Record<Exclude<TimerCue, 'none'>, Tone[]> = {
  beep: [{ hz: 1880, at: 0, dur: 0.4, peak: 0.9 }],
  'double-beep': [
    { hz: 1760, at: 0, dur: 0.12, peak: 0.9 },
    { hz: 1760, at: 0.2, dur: 0.12, peak: 0.9 },
  ],
  bell: bellStrikes(1),
  'bell-2': bellStrikes(2),
  'bell-3': bellStrikes(3),
  chime: [
    { hz: 1568, at: 0, dur: 0.6, peak: 0.45 },
    { hz: 2093, at: 0.15, dur: 0.8, peak: 0.45 },
  ],
  // A square wave is loud for its peak, and a buzzer is meant to be low.
  buzzer: [
    { hz: 180, at: 0, dur: 0.6, peak: 0.42, wave: 'square', hold: true },
    { hz: 184, at: 0, dur: 0.6, peak: 0.42, wave: 'square', hold: true },
  ],
  whistle: Array.from({ length: 6 }, (_, i) => whistleNote(i)),
  tick: [{ hz: 2000, at: 0, dur: 0.09, peak: 0.9 }],
  start: [{ hz: 2400, at: 0, dur: 0.06, peak: 0.9 }],
};

/** How long a cue sounds, in seconds: when its last tone ends. Nothing for `none`. */
export function cueSeconds(cue: TimerCue): number {
  if (cue === 'none') return 0;
  return Math.max(0, ...RECIPES[cue].map((tone) => tone.at + tone.dur));
}

/** `exponentialRampToValueAtTime` rejects a target of zero, so ramps end here. */
const GAIN_FLOOR = 0.0001;

/**
 * Schedules one tone. Gain is ramped rather than switched, because an instant
 * amplitude step produces an audible click at both ends of the tone.
 */
function scheduleTone(ctx: AudioContext, tone: Tone, scale: number): Sounding {
  const oscillator = ctx.createOscillator();
  const gain = ctx.createGain();
  oscillator.type = tone.wave ?? 'sine';
  oscillator.frequency.value = tone.hz;
  oscillator.connect(gain);
  gain.connect(ctx.destination);

  const start = ctx.currentTime + tone.at;
  const end = start + tone.dur;
  const peak = Math.max(GAIN_FLOOR, tone.peak * scale);
  gain.gain.setValueAtTime(GAIN_FLOOR, start);
  gain.gain.exponentialRampToValueAtTime(peak, start + 0.01);
  if (tone.hold) gain.gain.setValueAtTime(peak, Math.max(start + 0.01, end - 0.02));
  gain.gain.exponentialRampToValueAtTime(GAIN_FLOOR, end);

  oscillator.start(start);
  oscillator.stop(end + 0.02);
  return { oscillator, gain, end: end + 0.02 };
}

/** A tone that may still be playing: what a new cue fades out. */
interface Sounding {
  oscillator: OscillatorNode;
  gain: GainNode;
  /** The context time the tone stops by itself. */
  end: number;
}

/**
 * The last cue's tones. Each cue alone peaks below 1, but two at once could add up past it and
 * clip (#2712), so a new cue fades out whatever the last one is still playing: a quick ramp,
 * since a hard stop clicks.
 */
let sounding: Sounding[] = [];

function fadeOutSounding(ctx: AudioContext): void {
  const now = ctx.currentTime;
  // Cleared first, so a node that refuses the fade is never tried again.
  const last = sounding;
  sounding = [];
  for (const { oscillator, gain, end } of last) {
    if (end <= now) continue; // Already stopped by itself.
    try {
      gain.gain.cancelScheduledValues(now);
      gain.gain.setValueAtTime(Math.max(GAIN_FLOOR, gain.gain.value), now);
      gain.gain.exponentialRampToValueAtTime(GAIN_FLOOR, now + 0.015);
      oscillator.stop(now + 0.02);
    } catch {
      // A node that can't be faded still stops on its own schedule; the new cue plays anyway.
    }
  }
}

/**
 * What `navigator.audioSession` looks like where it exists (Safari 16.4+). Declared
 * here because TypeScript's DOM types don't include the Audio Session API yet.
 * https://w3c.github.io/audio-session/
 */
interface AudioSessionLike {
  type: string;
}

const SESSION_TYPE: Record<TimerAudioSession, string> = {
  mix: 'ambient',
  duck: 'transient',
  through: 'playback',
};

function audioSession(): AudioSessionLike | undefined {
  if (typeof navigator === 'undefined') return undefined;
  return (navigator as { audioSession?: AudioSessionLike }).audioSession;
}

/** True where the browser lets a page choose how its audio mixes with music. */
export function supportsAudioSession(): boolean {
  return audioSession() !== undefined;
}

/** Points `navigator.audioSession.type` at `mode`, where the browser has it. */
function applyAudioSession(mode: TimerAudioSession): void {
  const session = audioSession();
  if (!session) return;
  const type = SESSION_TYPE[mode];
  try {
    if (session.type !== type) session.type = type;
  } catch {
    // An unsupported type throws in some builds; the browser's default still plays.
  }
}

/**
 * Plays a cue at the master volume, if the alert mode allows sound.
 *
 * Applies the audio session first, so it is in place before the first sound of a
 * run. A preview passes an alert mode of `Beep` so it is heard whatever the lifter's
 * alert setting is.
 *
 * At volume 0 the context is still created and resumed, just nothing is scheduled:
 * the Start tap is the gesture iOS needs to unlock audio, so a lifter who starts at
 * 0 % and turns the volume up mid-run still hears the timer.
 */
export function playSound(
  cue: TimerCue,
  behavior: Pick<TimerBehavior, 'alert' | 'volume' | 'audioSession'>,
): void {
  if (cue === 'none' || !wantsBeep(behavior.alert)) return;
  applyAudioSession(behavior.audioSession);
  const ctx = getAudioContext();
  if (!ctx) return;

  try {
    // A context created before the first gesture, or auto-suspended on tab hide,
    // resumes here rather than silently playing nothing.
    if (ctx.state === 'suspended') void ctx.resume();
    if (behavior.volume <= 0) return;
    const scale = Math.min(100, behavior.volume) / 100;
    fadeOutSounding(ctx);
    sounding = RECIPES[cue].map((tone) => scheduleTone(ctx, tone, scale));
  } catch {
    // Audio is an enhancement; a refused or exhausted context must not break the tick.
  }
}

/** A vibration pattern, where supported and enabled. */
export function buzz(mode: TimerAlertMode, pattern: number | number[]): void {
  if (!wantsBuzz(mode)) return;
  if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') return;
  try {
    navigator.vibrate(pattern);
  } catch {
    // Ignored by design — desktop browsers and locked-down contexts both no-op here.
  }
}

// ---------------------------------------------------------------------------
// Screen wake lock
// ---------------------------------------------------------------------------

/**
 * Requests a screen wake lock, returning the sentinel or `null`.
 *
 * Callers must re-request on `visibilitychange`: per the Screen Wake Lock spec
 * (§3.3), the lock is released whenever the document becomes hidden, and it is
 * NOT restored when the document becomes visible again. Acquiring once at the
 * start of a session would therefore stop working after the first tab switch.
 */
export async function requestWakeLock(): Promise<WakeLockSentinel | null> {
  if (typeof navigator === 'undefined' || !('wakeLock' in navigator)) return null;
  try {
    return await navigator.wakeLock.request('screen');
  } catch {
    // NotAllowedError when the document is hidden or the battery is low. The timer
    // still keeps correct time — only the screen dims.
    return null;
  }
}

/** Releases a sentinel, tolerating one that the browser already revoked. */
export async function releaseWakeLock(sentinel: TimerWakeLock | null): Promise<void> {
  if (!sentinel) return;
  try {
    await sentinel.release();
  } catch {
    // Already released by the browser (tab hidden, screen off). Nothing to do.
  }
}
