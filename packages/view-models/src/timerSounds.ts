// The rest timer's sounds as data (#1584, #3082): what each cue is made of, one list of tones the
// web renders with Web Audio oscillators (apps/web/lib/timerAlerts.ts) and the phone renders to PCM
// in its native module (apps/mobile/modules/workout-timer, TimerTones.kt). Both follow the same
// envelope, described on `TimerTone`, so a bell sounds the same on either.
import { LIFT_CHANGE_NAME } from '@lifting-logbook/core';
import type { TimerAlertMode, TimerCue, TimerPhaseKind } from '@lifting-logbook/core';

/**
 * One oscillator. `at` and `dur` are seconds from the cue's start; `peak` is the gain at volume
 * 100. A tone rises to its peak over 10 ms, then rings down exponentially to silence at `dur`, like
 * a struck bell; with `hold` it stays at its peak until 20 ms before `dur`, then releases, like a
 * buzzer.
 */
export interface TimerTone {
  hz: number;
  at: number;
  dur: number;
  peak: number;
  wave: 'sine' | 'square';
  hold: boolean;
}

/**
 * A bell's partials: a fundamental plus the inharmonic overtones (×2, ×2.76, ×5.4) that make a
 * struck metal bar sound like a bell rather than a beep. The upper partials die away faster, as
 * they do on a real bell.
 *
 * Pitched where a phone's small speaker is loudest, 1.5 to 3 kHz (#2712): the fundamental and its
 * octave carry the sound, and the two upper partials, out of that range, stay faint.
 */
const BELL_HZ = 1500;

/** Seconds between the strikes of a Bell ×2 or ×3. */
const BELL_GAP = 0.4;

function tone(hz: number, at: number, dur: number, peak: number, shape: Partial<Pick<TimerTone, 'wave' | 'hold'>> = {}): TimerTone {
  return { hz, at, dur, peak, wave: shape.wave ?? 'sine', hold: shape.hold ?? false };
}

/**
 * A bell struck `count` times. Each strike but the last is damped when the next one lands, as a
 * hand on the bell would, so strikes never ring over each other; the last rings out in full.
 */
function bellStrikes(count: number): TimerTone[] {
  const tones: TimerTone[] = [];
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
      tones.push(tone(BELL_HZ * ratio, at, ringOut ? dur : Math.min(dur, BELL_GAP), peak));
    }
  }
  return tones;
}

/** A referee-style trill: two pitches alternating every 70 ms. */
const whistleNote = (i: number): TimerTone => tone(i % 2 === 0 ? 2600 : 3000, i * 0.07, 0.07, 0.9, { hold: true });

/**
 * How each cue is built. At volume 100 the peaks of one cue's simultaneous tones add up to between
 * 0.8 and 1 (#2712): near full scale, so a phone's speaker plays them as loud as it can, and never
 * over 1, so nothing clips. The tones a lifter hears most, the bells, the tick and the start, sit
 * between 1.5 and 3 kHz, where a phone's speaker is loudest. `beep` and `tick` are the timer's
 * original set-end and countdown tones, raised an octave or so.
 */
export const TIMER_SOUND_RECIPES: Readonly<Record<Exclude<TimerCue, 'none'>, readonly TimerTone[]>> = {
  beep: [tone(1880, 0, 0.4, 0.9)],
  'double-beep': [tone(1760, 0, 0.12, 0.9), tone(1760, 0.2, 0.12, 0.9)],
  bell: bellStrikes(1),
  'bell-2': bellStrikes(2),
  'bell-3': bellStrikes(3),
  chime: [tone(1568, 0, 0.6, 0.45), tone(2093, 0.15, 0.8, 0.45)],
  // A square wave is loud for its peak, and a buzzer is meant to be low.
  buzzer: [tone(180, 0, 0.6, 0.42, { wave: 'square', hold: true }), tone(184, 0, 0.6, 0.42, { wave: 'square', hold: true })],
  whistle: Array.from({ length: 6 }, (_, i) => whistleNote(i)),
  tick: [tone(2000, 0, 0.09, 0.9)],
  start: [tone(2400, 0, 0.06, 0.9)],
};

/** How long a cue sounds, in seconds: when its last tone ends. Nothing for `none`. */
export function cueSeconds(cue: TimerCue): number {
  if (cue === 'none') return 0;
  return Math.max(0, ...TIMER_SOUND_RECIPES[cue].map((t) => t.at + t.dur));
}

/** True when the alert mode calls for sound. */
export function alertWantsSound(mode: TimerAlertMode): boolean {
  return mode === 'Both' || mode === 'Beep';
}

/** Each phase kind's heading in the Sounds settings and what it covers, in `TIMER_PHASE_KINDS` order. */
export const PHASE_SOUND_COPY = {
  prep: { title: 'Prepare', hint: 'The setup countdown before a set' },
  set: { title: 'Set', hint: 'Warm-up and working sets, and a complex’s work' },
  rest: { title: 'Rest', hint: 'Between sets, and between a complex’s rounds' },
  activation: { title: 'Activation', hint: 'Before a lift with an activation movement' },
  liftChange: { title: LIFT_CHANGE_NAME, hint: 'Before each lift’s first set, to load the bar' },
} satisfies Record<TimerPhaseKind, { title: string; hint: string }>;

/** A countdown's length as the settings show it. */
export const countdownText = (seconds: number): string => (seconds === 0 ? 'Off' : `${seconds} s`);
