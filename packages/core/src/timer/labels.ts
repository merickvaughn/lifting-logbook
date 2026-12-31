import { formatDuration, isLeadIn } from './clock';
import { LIFT_CHANGE_NAME } from './types';
import type { TimerPhase, TimerPhaseKind, TimerSpeech } from './types';

/**
 * Copy shared by the web's timer sheet and dock, and by mobile's
 * timer screens (#1634).
 *
 * The two are halves of one session by design — a lifter moves between them
 * mid-workout — so deriving the same four values independently in each let them
 * drift: the overrun-rest button read "Next set" in the dock and "Start next
 * set" on the page, and ending a session was "End timer" in one and "Reset
 * session" in the other. Derive once here instead.
 */

/** The countdown, signed so an overrun reads `+4:03`. */
export function signedTime(remaining: number, overrun: boolean): string {
  return `${overrun ? '+' : ''}${formatDuration(remaining)}`;
}

/**
 * What the timer shows a lift as: its display name, else the stored `lift` (#1811). A lift stored
 * under an id carries its name, while `lift` stays the key overrides are saved under.
 */
export function liftLabel(entry: { lift: string; name?: string | undefined }): string {
  return entry.name ?? entry.lift;
}

/**
 * Whose phase it is (#1876): a superset round's rest is the group's, "Superset A", not the last
 * lift's; every other phase is its lift's.
 */
export function phaseSubject(phase: TimerPhase): string {
  // A round's rest names the round's lifts, so it says it covers them all (#1886).
  if (isRoundRest(phase) && phase.groupTitle) {
    return phase.groupLifts ? `${phase.groupTitle} (${phase.groupLifts})` : phase.groupTitle;
  }
  return liftLabel(phase);
}

/** The rest after a superset or circuit round (#1876): it belongs to every lift of the round, not to one. */
export function isRoundRest(phase: Pick<TimerPhase, 'kind' | 'groupTitle' | 'round' | 'groupGap'>): boolean {
  // The rest between two lifts of a round (#1886) is the lift's own: the round goes on after it.
  return phase.kind === 'rest' && !!phase.groupTitle && !!phase.round && !phase.groupGap;
}

/**
 * `Superset A · Round 2 of 3` for a grouped working set or its round's rest. Nothing for a warm-up,
 * which is done lift by lift before the rounds, so naming the group on each would only crowd the queue.
 */
export function groupPlaceLabel(phase: Pick<TimerPhase, 'groupTitle' | 'round' | 'rounds'>): string | undefined {
  return phase.groupTitle && phase.round ? `${phase.groupTitle} · Round ${phase.round} of ${phase.rounds}` : undefined;
}

/** `Paused · Rest`, or just the phase label when running. */
export function phaseLabel(phase: TimerPhase, paused: boolean): string {
  return `${paused ? 'Paused · ' : ''}${phase.label}`;
}

/**
 * Per-kind copy, one entry per `TimerPhaseKind`.
 *
 * Each of these is a `Record` over the kind rather than an `if` chain so that a
 * kind added to `TIMER_PHASE_KINDS` without an entry here is a compile error —
 * the chains these replaced each ended in a fallthrough (`phaseSubLabel` treated
 * anything that wasn't `rest` or `activation` as a set; the queue badge read
 * "Set" for any unknown kind), so a new kind typechecked and rendered as the
 * wrong thing. `labels.test.ts` iterates the array as the runtime check.
 */
const PHASE_SUB_LABEL = {
  // A prep lasts seconds, so it says outright that it leads into the set (#2313). The longer line
  // wraps in the dial, so the reps and weight stay together, as on a rest below.
  prep: (phase) => `Get ready: ${phase.set.setLabel} · ${phase.set.spec.replace(/ /g, '\xa0')}`,
  set: (phase) => `${phase.set.setLabel} · ${phase.set.spec}`,
  // An activation carries the movement name and no prescription, so the
  // `label · spec` form would render a dangling separator.
  activation: (phase) => phase.set.setLabel,
  // The lift and its first set, which the lifter loads the bar for (#3064). The set and its weight
  // stay on one line, so a narrow dial breaks after the lift rather than before the weight.
  liftChange: (phase) =>
    `Load the bar for ${liftLabel(phase)}: ${`${phase.set.setLabel} · ${phase.set.spec}`.replace(/ /g, '\xa0')}`,
  // The next set's reps and weight too, which the lifter needs to load the bar, kept on one
  // line so a narrow dial doesn't split "5 ×" from "300 lbs" (#1882).
  rest: (phase) =>
    phase.next ?
      `Up next: ${liftLabel(phase.next)} · ${phase.next.setLabel} · ${phase.next.spec.replace(/ /g, '\u00a0')}`
    : 'Last set done',
} satisfies Record<TimerPhaseKind, (phase: TimerPhase) => string>;

/** What the current phase is for: the set being performed, or what rest precedes. */
export function phaseSubLabel(phase: TimerPhase): string {
  return PHASE_SUB_LABEL[phase.kind](phase);
}

const QUEUE_ROW_DETAIL = {
  prep: () => '',
  set: (phase) => ` · ${phase.set.spec}`,
  // A round's rest already names its group (`phaseSubject`); the round follows.
  // The rest between two lifts of a round (#1886) says where it leads: "Bench Press → Deadlift".
  rest: (phase) =>
    isRoundRest(phase) ? ` · Round ${phase.round} of ${phase.rounds}`
    : phase.groupGap && phase.next ? ` → ${liftLabel(phase.next)}`
    : '',
  activation: (phase) => ` · ${phase.set.setLabel}`,
  liftChange: () => '',
} satisfies Record<TimerPhaseKind, (phase: TimerPhase) => string>;

/** What follows the lift name on a session-queue row: the prescription, the movement, or a rest's round. */
export function queueRowDetail(phase: TimerPhase): string {
  return QUEUE_ROW_DETAIL[phase.kind](phase);
}

/**
 * Where the run is in the whole workout, for both surfaces' headers (#1882).
 *
 * "Workout" sets it apart from each lift's own "Set 1", since the count takes in
 * warm-ups and every lift. During a rest the set it follows is done, so it says so
 * rather than reading as the set still to do.
 */
export function workoutProgressLabel(
  phase: TimerPhase | null,
  ordinal: { current: number; total: number },
): string {
  // Not a count of sets done: a run started partway didn't do the sets before it, which the details
  // list leaves unticked (#2731). Two testers read a position here ("Workout set 5 of 12 done", then
  // "After workout set 5 of 12") as five sets done, so a lift's rest names the set it follows, as
  // the list does. It doesn't say "done": Previous can land on a rest whose set wasn't run, and the
  // list leaves that set unticked. A round's rest follows the whole round, so it keeps its place in
  // the workout.
  if (phase?.kind === 'rest') {
    return isRoundRest(phase) || phase.stageRest === true ?
        `After workout set ${ordinal.current} of ${ordinal.total}`
      : `After ${liftLabel(phase)} ${phase.set.setLabel}`;
  }
  // An activation, a lift change or a prep comes before the set, so it isn't called one (#2313).
  if (phase && (isLeadIn(phase) || phase.kind === 'prep')) {
    return `Before workout set ${ordinal.current} of ${ordinal.total}`;
  }
  return `Workout set ${ordinal.current} of ${ordinal.total}`;
}

/**
 * Whether a rest's sub-label already names the next lift, so a surface shows no
 * other lift beside it (#1834 on the dock, #1882 on the sheet and the page). A
 * round's rest names its group instead, which stays.
 */
export function restNamesNextLift(phase: TimerPhase): boolean {
  return phase.kind === 'rest' && phase.next != null && !isRoundRest(phase);
}

/**
 * The primary control's label, for both surfaces. It names the phase it ends (#2730): a bare "Skip"
 * read like a set row's "Skip set N today", which drops the set. A set's is "End set", not "Skip
 * set", for the same reason: it ends the set's countdown and logs nothing.
 */
export function primaryActionLabel(
  running: boolean,
  phase: TimerPhase | null,
  overrun: boolean,
): string {
  if (!running) return 'Start';
  switch (phase?.kind) {
    case 'rest':
      return overrun ? 'Start next set' : 'Skip rest';
    case 'prep':
      return 'Skip prep';
    case 'activation':
      return 'Skip activation';
    case 'liftChange':
      // Named as the phase is, "Lift change" (#3064). Past 0:00 a lift change set to wait is over and
      // waiting on the lifter, so the control says they are ready.
      return overrun ? `${LIFT_CHANGE_NAME} done` : `Skip ${LIFT_CHANGE_NAME.toLowerCase()}`;
    default:
      return 'End set';
  }
}

/** A length said aloud: "2 minutes", "1 minute 30 seconds", "45 seconds". */
export function spokenDuration(seconds: number): string {
  const whole = Math.max(0, Math.round(seconds));
  const minutes = Math.floor(whole / 60);
  const rest = whole % 60;
  const unit = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
  if (minutes === 0) return unit(rest, 'second');
  return rest === 0 ? unit(minutes, 'minute') : `${unit(minutes, 'minute')} ${unit(rest, 'second')}`;
}

/**
 * A set's prescription said aloud, as a lifter says it: "300 lbs × 5" (the queue's order) and
 * "5 × 300 lbs" both as "300 lbs for 5", since a voice reads "×" as "times". The side that is a
 * bare count, or AMRAP, is the reps.
 */
function spokenSpec(spec: string): string {
  const [left, right, ...rest] = spec.replace(/\s+/g, ' ').split('×').map((side) => side.trim());
  if (!left || !right || rest.length > 0) return spec;
  const reps = /^(\d+|AMRAP)$/i;
  if (reps.test(right)) return `${left} for ${right}`;
  if (reps.test(left)) return `${right} for ${left}`;
  return `${left} for ${right}`;
}

/** What starts, by name: "Rest", "Set 2", "Get ready", or an activation's movement (#2712). */
const PHASE_SPOKEN_NAME = {
  prep: () => 'Get ready',
  set: (phase) => phase.set.setLabel,
  // A round's rest carries a sentence for the screen ("Every 60 seconds: next round starts by
  // itself"), too long to say between rounds, so it is said as plain "Rest".
  rest: (phase) => (isRoundRest(phase) ? 'Rest' : phase.label),
  activation: (phase) => phase.set.setLabel,
  liftChange: () => LIFT_CHANGE_NAME,
} satisfies Record<TimerPhaseKind, (phase: TimerPhase) => string>;

/** What starts, and what it holds: the lift and the set to do, or the rest's length and what's next. */
const PHASE_SPOKEN_FULL = {
  prep: (phase) => `Get ready: ${liftLabel(phase)}, ${phase.set.setLabel}`,
  set: (phase) => {
    const spec = spokenSpec(phase.set.spec);
    return `${liftLabel(phase)}, ${phase.set.setLabel}${spec ? `, ${spec}` : ''}`;
  },
  rest: (phase) => {
    const name = PHASE_SPOKEN_NAME.rest(phase);
    // A round whose work ran past its slot has no rest left, so no length is said.
    const rest = phase.dur > 0 ? `${name}, ${spokenDuration(phase.dur)}` : name;
    if (!phase.next || !restNamesNextLift(phase)) return rest;
    // The next set's weight too, as the screen shows it, so the lifter can load the bar (#3396).
    const spec = spokenSpec(phase.next.spec);
    return `${rest}. Up next: ${liftLabel(phase.next)}, ${phase.next.setLabel}${spec ? `, ${spec}` : ''}`;
  },
  activation: (phase) => `${liftLabel(phase)}, ${phase.set.setLabel}`,
  liftChange: (phase) => {
    const spec = spokenSpec(phase.set.spec);
    return `${LIFT_CHANGE_NAME}: load the bar for ${liftLabel(phase)}, ${phase.set.setLabel}${spec ? `, ${spec}` : ''}`;
  },
} satisfies Record<TimerPhaseKind, (phase: TimerPhase) => string>;

/** What the timer says as a phase starts (#2712), in the lifter's chosen {@link TimerSpeech}. */
export function phaseSpeech(phase: TimerPhase, speech: TimerSpeech): string {
  return (speech === 'name' ? PHASE_SPOKEN_NAME : PHASE_SPOKEN_FULL)[phase.kind](phase);
}

/** Said when the last phase ends and the timed workout is done. */
export const WORKOUT_DONE_SPEECH = 'Workout done';

/**
 * Ending a session clears the run on both surfaces, so it gets one name.
 *
 * "End timer" is kept over the page's old "Reset session" because "reset"
 * suggests returning to the first phase rather than stopping.
 */
export const END_SESSION_LABEL = 'End timer';

/**
 * Restarting the current set, rest or prep from its full length (#2187). "Countdown"
 * keeps it apart from ending the session and from restarting the whole workout.
 */
export const RESET_PHASE_LABEL = 'Reset countdown';

/**
 * Restarting the set the timer is on from its first phase (#3065), with no set to name: before a
 * session, and on an activation or a lift change, where the button is disabled. "Set" keeps it apart
 * from Reset countdown, which restarts only the phase on screen.
 */
export const RESTART_SET_LABEL = 'Restart this set';

/**
 * The Restart button's words on `phase` (#3065): the set it restarts, by its own label ("Restart Set
 * 1", "Restart Warm-up 2"). On a rest that is the set just done, which the progress line names, while
 * the logger already marks the next set as the timer's: naming it keeps the two from being read as
 * the same set (the owner's choice). {@link RESTART_SET_LABEL} where no set has begun.
 */
export function restartSetLabel(phase: TimerPhase | null | undefined): string {
  return phase && !isLeadIn(phase) ? `Restart ${phase.set.setLabel}` : RESTART_SET_LABEL;
}
