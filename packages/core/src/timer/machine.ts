// The timer's state machine, as pure functions: a run and an event in, the next run
// out (`reduceTimerRun`), and the sound and vibration a tick calls for
// (`timerTickCue`). Each app keeps its own tick loop, persistence and alert
// plumbing, and calls these for every decision (ADR-050 decision 6).

import { comparePhaseKeys, phaseKey, reanchorIndex } from './anchor';
import { isLeadIn, nudgeable, phaseEndedAt, phaseRemaining } from './clock';
import { currentSetOf, doneThroughIndex, snapshotClassifications } from './queue';
import type { TimerCue } from './alerts';
import type {
  TimerBehavior,
  TimerLiftPlan,
  TimerPhase,
  TimerRunState,
  TimerWorkoutKey,
} from './types';

/**
 * How late a phase-end cue may still play. A hidden desktop tab's interval runs
 * about once a second, so a real transition is noticed within ~1.2 s; anything
 * older ended while the app was asleep and is settled without a sound.
 */
export const STALE_CUE_MS = 2_000;

/** Something that moves a run. */
export type TimerEvent =
  /**
   * Starts (or restarts) the session at a queue index; past the end, ends it.
   * `startedAt` defaults to `now`, but an auto-advance passes the instant the
   * previous phase actually ended. `paused` starts it paused.
   */
  | { type: 'start'; index: number; startedAt?: number; paused?: boolean }
  /**
   * Starts at the first timed phase of a set. A start back to the set the run is on, or to an
   * earlier one, keeps the sets the run ticked before it (#3065).
   */
  | { type: 'startAtSet'; setIndex: number }
  /**
   * Restarts the set the run is on (#3065) from its first timed phase, as that set's ▶ does: the set
   * the progress line names, which on a rest is the set the rest follows. Keeps a pause and the sets
   * ticked before it. On an activation or a lift change the set hasn't begun: a no-op.
   */
  | { type: 'restartSet' }
  /**
   * Advances one phase, ending the session past the last one. A paused run stays
   * paused unless `paused: false` asks for the next phase to start running (#2397).
   */
  | { type: 'next'; paused?: boolean }
  /**
   * The lifter logged a set (#2709): when the run is on that set (its prep, its work or a
   * rest-pause stage, or the rest leading to it), moves to the first phase after it, its rest as
   * a rule, keeping a pause. Past the last phase, ends the session. On any other phase, a no-op.
   */
  | { type: 'finishSet'; setIndex: number }
  /** Steps back one phase, keeping a pause (#2397). No-op at the start. */
  | { type: 'previous' }
  | { type: 'togglePause' }
  /** Adds or removes seconds from the current rest phase. */
  | { type: 'nudge'; seconds: number }
  /**
   * Restarts the current phase at its full planned length (#2187), dropping any
   * nudge. A paused run stays paused.
   */
  | { type: 'reset' }
  | { type: 'end' }
  /** Re-resolves the run's anchor against a queue rebuilt under it. */
  | { type: 'reanchor' }
  /** A clock tick: settles a phase that has ended. */
  | { type: 'tick' };

/** What the reducer reads besides the run. */
export interface TimerMachineContext {
  /** The queue as currently built (from the run's pinned classifications, when it has them). */
  queue: readonly TimerPhase[];
  /** The plan, for pinning classifications when a session first starts. */
  lifts: readonly TimerLiftPlan[];
  workout: TimerWorkoutKey;
  behavior: Pick<TimerBehavior, 'countUp'>;
  /** Epoch milliseconds. */
  now: number;
}

/**
 * The phase a run is on, read through its anchor rather than through `run.idx`,
 * which is a cache that can lag a queue rebuild. `null` when the anchor isn't in
 * the queue exactly (a `reanchor` event settles that).
 */
export function activeTimerPhase(
  queue: readonly TimerPhase[],
  run: TimerRunState | null,
): { index: number; phase: TimerPhase } | null {
  if (!run) return null;
  const anchored = reanchorIndex(queue, run.on);
  const phase = anchored.exact ? queue[anchored.index] : undefined;
  return phase ? { index: anchored.index, phase } : null;
}

/**
 * The flat index of the first set a list ticks as done (#2731): the first set the run reached at or
 * after where it started, read through the queue as it is now. The sets before it weren't done by
 * the timer. A start on a set's rest, where Previous can move it, is after that set, so the set
 * isn't ticked until the run steps back onto it. 0 with no run, or a run saved before `startedFrom`.
 */
export function doneFromIndex(queue: readonly TimerPhase[], run: TimerRunState | null): number {
  const key = run?.startedFrom;
  if (!key) return 0;
  const start = queue[reanchorIndex(queue, key).index];
  return start ? doneThroughIndex(start) + 1 : 0;
}

/**
 * The set Restart this set restarts (#3065) when the run is on `phase`: the set the progress line
 * names (a rest follows its set, a prep precedes it). `null` on an activation or a lift change,
 * before the set begins, and with no phase.
 */
export function restartableSetIndex(phase: TimerPhase | null | undefined): number | null {
  return phase && !isLeadIn(phase) ? phase.setIndex : null;
}

/**
 * The index of a set's first timed phase, its prep or the set itself: the activation and the lift
 * change (#3064) share the `setIndex` of the lift's first set (as a prep does), so a plain match
 * would land on a hip-airplane countdown instead of on that set. -1 when the queue has no such set.
 */
function firstPhaseOfSet(queue: readonly TimerPhase[], setIndex: number): number {
  return queue.findIndex((p) => p.setIndex === setIndex && !isLeadIn(p));
}

/** A rest that hands over to the next phase on a fixed clock: an interval's or work/rest round's. */
function isClockRest(phase: TimerPhase | undefined): boolean {
  return phase?.kind === 'rest' && phase.autoAdvance === true && phase.stageRest !== true;
}

function startAt(
  run: TimerRunState | null,
  ctx: TimerMachineContext,
  index: number,
  startedAt?: number,
  paused?: boolean,
  lifterStart = false,
): TimerRunState | null {
  const target = ctx.queue[index];
  if (!target) return null;
  const from = startedAt ?? ctx.now;
  const on = phaseKey(target);
  // Where the lifter started the run (#2731): set by a start of theirs, moved back by a step before
  // it, and kept by everything else. A run saved before the field has none, and keeps none.
  const kept = run?.startedFrom;
  const startedFrom =
    lifterStart || !run ? on
    : kept !== undefined && comparePhaseKeys(on, kept) < 0 ? on
    : kept;
  return {
    idx: index,
    // The shape-stable identity of the phase — what every later queue rebuild
    // re-derives `idx` from (see `reanchor`). Always a fresh object: every other
    // event spreads `run` and keeps this reference, so `startedNewPhase` reads a new
    // `on` as a new phase.
    on,
    ...(startedFrom !== undefined && { startedFrom }),
    startedAt: from,
    pausedMs: 0,
    // A re-anchor onto a surviving phase keeps a paused run paused — the
    // lifter's explicit pause outranks the fresh start.
    pausedAt: paused ? from : null,
    bonus: 0,
    workout: ctx.workout,
    // Pinned once, the first time a session starts, then carried forward
    // unchanged by every later start this same run makes — advancing, jumping to
    // a different set, resuming after a backgrounded app. Re-snapshotting on
    // every start would defeat the pin: a jump-to-set after another surface's
    // fetch resolves differently would silently re-diverge the two mid-run (#966).
    classifications: run?.classifications ?? snapshotClassifications(ctx.lifts),
  };
}

/**
 * The next run after `event`. Returns `run` itself when nothing changes, so a
 * caller can skip a write by comparing identity.
 */
export function reduceTimerRun(
  run: TimerRunState | null,
  event: TimerEvent,
  ctx: TimerMachineContext,
): TimerRunState | null {
  switch (event.type) {
    case 'start':
      return startAt(run, ctx, event.index, event.startedAt, event.paused, true);

    case 'startAtSet': {
      // Starting the whole session still reaches the activation, because that starts at index 0,
      // the head of the queue.
      const found = firstPhaseOfSet(ctx.queue, event.setIndex);
      const index = found < 0 ? 0 : found;
      // A ▶ back to where the run is, or before it, restarts it there (#3065): only the timer moves,
      // so the sets it ticked before that point stay ticked. A ▶ ahead is where the lifter started,
      // and the sets it skips aren't done (#2731).
      const at = activeTimerPhase(ctx.queue, run)?.index;
      return startAt(run, ctx, index, undefined, undefined, at === undefined || index > at);
    }

    case 'restartSet': {
      const setIndex = restartableSetIndex(activeTimerPhase(ctx.queue, run)?.phase);
      const index = setIndex === null ? -1 : firstPhaseOfSet(ctx.queue, setIndex);
      return run && index >= 0 ? startAt(run, ctx, index, undefined, run.pausedAt !== null) : run;
    }

    // A lifter who paused on purpose keeps the pause across Skip and Previous, as
    // across Reset and a rebuilt plan; Skip can also ask to start running (#2397).
    case 'next':
      return startAt(run, ctx, run ? run.idx + 1 : 0, undefined, event.paused ?? run?.pausedAt != null);

    case 'finishSet': {
      const active = activeTimerPhase(ctx.queue, run);
      if (!run || !active) return run;
      // On the set, or on the rest that leads to it (a lifter who started it early); once on its
      // own rest, the timer is on the next set. An activation isn't the set. A lift change is treated
      // as the set's prep is, on purpose (#3064): a lifter who loads the bar and logs the set at once
      // moves on to its rest. The set is done at the first phase that counts it done: its rest, as a rule.
      const { phase, index } = active;
      if (phase.kind === 'activation' || currentSetOf(phase)?.setIndex !== event.setIndex) return run;
      const after = ctx.queue.findIndex((p, i) => i > index && doneThroughIndex(p) >= event.setIndex);
      // An interval's or a work/rest round's clock sets the pace, its rests handing over by
      // themselves: a Log there leaves it, or every later round would start early.
      if (isClockRest(phase) || isClockRest(ctx.queue[after])) return run;
      return startAt(run, ctx, after < 0 ? ctx.queue.length : after, undefined, run.pausedAt !== null);
    }

    case 'previous':
      return run && run.idx > 0 ? startAt(run, ctx, run.idx - 1, undefined, run.pausedAt !== null) : run;

    case 'togglePause':
      if (!run) return run;
      // Fold the completed pause into the running total so elapsed stays a pure
      // wall-clock subtraction rather than needing a list of pause intervals.
      return run.pausedAt !== null
        ? { ...run, pausedMs: run.pausedMs + (ctx.now - run.pausedAt), pausedAt: null }
        : { ...run, pausedAt: ctx.now };

    case 'nudge': {
      if (!run) return run;
      // Clamp the bonus itself, not just its effect. `phaseDuration` floors the
      // *result* at zero, so an unbounded negative bonus accumulates invisibly:
      // after ten −30s presses on a 4:00 rest, the next two +30s presses change
      // nothing on screen and the button reads as dead.
      const phase = activeTimerPhase(ctx.queue, run)?.phase;
      const floor = phase && nudgeable(phase) ? -phase.dur : 0;
      const bonus = Math.max(floor, run.bonus + event.seconds);
      return bonus === run.bonus ? run : { ...run, bonus };
    }

    case 'reset': {
      // A fresh start on the phase the run is on, so its clock, its nudge and its
      // countdown cues all begin again. Read through the anchor, as `tick` does.
      const active = activeTimerPhase(ctx.queue, run);
      return active ? startAt(run, ctx, active.index, undefined, run?.pausedAt != null) : run;
    }

    case 'end':
      return null;

    case 'reanchor': {
      // The queue is derived from settings and the plan, so a settings change
      // mid-session, or a fresh mount that builds from defaults before the
      // persisted settings arrive, can shift every index under a live run. The
      // run's anchor (a shape-stable key) is re-resolved against the queue as it
      // now is (issues #972, #980):
      // - same phase, maybe at a new index → keep the clock, re-point `idx`;
      // - phase gone → a fresh start on the nearest surviving phase after it,
      //   still paused if the run was paused;
      // - nothing survives after it, or the plan was reordered → the session is over.
      if (!run) return run;
      const anchored = reanchorIndex(ctx.queue, run.on);
      if (anchored.index === -1) return null;
      if (anchored.exact) return anchored.index === run.idx ? run : { ...run, idx: anchored.index };
      return startAt(run, ctx, anchored.index, undefined, run.pausedAt !== null);
    }

    case 'tick': {
      if (!run || run.pausedAt !== null) return run;
      // Resolves the phase again rather than taking the caller's: the queue is a
      // few dozen phases, and the reducer stays callable with nothing but the run.
      const active = activeTimerPhase(ctx.queue, run);
      if (!active) return run;
      const { index, phase } = active;
      if (phaseRemaining(phase, run, ctx.now) > 0) return run;
      // An interval's rest (#1556) is fixed, so it moves on even when rest counts up.
      if (phase.kind === 'rest' && ctx.behavior.countUp && phase.autoAdvance !== true) return run;
      // A lift change set to wait (#3064) counts up until the lifter goes on.
      if (phase.waitsForTap === true) return run;
      // Start the next phase from the instant this one actually ended, not from
      // now. A hidden tab's interval is throttled to ~1/s and stopped outright on
      // a locked phone, so `now` here would hand back a full fresh phase on
      // return: lock the phone during a 60s set, unlock five minutes later, and
      // the lifter is told to rest the full 4:00 having already stood there for five.
      const endedAt = phaseEndedAt(phase, run);
      return startAt(run, ctx, index + 1, Math.min(endedAt, ctx.now));
    }
  }
}

/**
 * Whether `next` begins a phase afresh rather than continuing `previous`'s: a new
 * start, an advance, or a re-anchor onto a surviving phase. Pausing, nudging and
 * re-pointing `idx` continue the same phase.
 */
export function startedNewPhase(
  previous: TimerRunState | null,
  next: TimerRunState | null,
): boolean {
  return next !== null && (previous === null || next.on !== previous.on || next.startedAt !== previous.startedAt);
}

/** What one tick should sound, and the bookkeeping that keeps it from repeating. */
export interface TimerTickCue {
  /**
   * The last whole second a countdown cue fired for, or `0` once the phase-end cue
   * has fired. Pass it back as `alertedAt` on the next tick, and reset it to `-1`
   * whenever {@link startedNewPhase} says a phase began.
   */
  alertedAt: number;
  /** A sound to play now, or `null`. */
  sound: TimerCue | null;
  /** A vibration pattern to play now, or `null`. */
  vibrate: number | number[] | null;
}

/**
 * The cue a tick calls for on the run's active phase.
 *
 * Each phase kind ticks through its own countdown (#1584), rest included: a timed
 * complex's round has no "Prepare" before it, so the end of rest is its only
 * warning. The phase end cues once; a phase that ended more than
 * {@link STALE_CUE_MS} ago, while the app was asleep, is settled silently, since
 * catching up walks one phase per tick and cueing each would stack bells.
 *
 * @param alertedAt - from the previous tick's result; `-1` at the start of a phase.
 * @param isLast - whether `phase` is the session's last, which ends with `behavior.done`.
 */
export function timerTickCue(input: {
  phase: TimerPhase;
  run: TimerRunState;
  now: number;
  alertedAt: number;
  isLast: boolean;
  behavior: Pick<TimerBehavior, 'sounds' | 'done'>;
}): TimerTickCue {
  const { phase, run, now, alertedAt, isLast, behavior } = input;
  const quiet = { alertedAt, sound: null, vibrate: null };
  if (run.pausedAt !== null) return quiet;

  const left = phaseRemaining(phase, run, now);
  if (left > 0) {
    const { countdown, tick } = behavior.sounds[phase.kind];
    if (countdown <= 0 || left > countdown) return quiet;
    const second = Math.ceil(left);
    return second === alertedAt ? quiet : { alertedAt: second, sound: tick, vibrate: null };
  }

  if (alertedAt === 0) return quiet;
  const endedAt = phaseEndedAt(phase, run);
  if (now - endedAt > STALE_CUE_MS) return { alertedAt: 0, sound: null, vibrate: null };
  return {
    alertedAt: 0,
    sound: isLast ? behavior.done : behavior.sounds[phase.kind].end,
    vibrate: phase.kind === 'rest' ? [120, 80, 120] : 200,
  };
}
