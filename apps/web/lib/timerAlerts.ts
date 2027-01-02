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
import { TIMER_SOUND_RECIPES, alertWantsSound, type TimerTone } from '@lifting-logbook/view-models/timer';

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

/** True when the mode calls for haptics. */
function wantsBuzz(mode: TimerAlertMode): boolean {
  return mode === 'Both' || mode === 'Vibrate';
}

// ---------------------------------------------------------------------------
// Sounds (#1584)
// ---------------------------------------------------------------------------

// The cues' tones and their envelope are view-models' (`TIMER_SOUND_RECIPES`, `TimerTone`), shared
// with the phone, which renders the same tones natively (#3082). This file only plays them.
export { cueSeconds } from '@lifting-logbook/view-models/timer';

/** `exponentialRampToValueAtTime` rejects a target of zero, so ramps end here. */
const GAIN_FLOOR = 0.0001;

/**
 * Schedules one tone. Gain is ramped rather than switched, because an instant
 * amplitude step produces an audible click at both ends of the tone.
 */
function scheduleTone(ctx: AudioContext, tone: TimerTone, scale: number): Sounding {
  const oscillator = ctx.createOscillator();
  const gain = ctx.createGain();
  oscillator.type = tone.wave;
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
      gain.gain.setValueAtTime(gain.gain.value, now);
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
  if (cue === 'none' || !alertWantsSound(behavior.alert)) return;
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
    sounding = TIMER_SOUND_RECIPES[cue].map((tone) => scheduleTone(ctx, tone, scale));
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
