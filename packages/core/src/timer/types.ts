/**
 * Rest-timer domain types.
 *
 * Infrastructure-free by construction: nothing here touches storage, `Date.now()`,
 * or any browser API. Each app owns its tick loop and supplies the storage and
 * alerts behind the ports in `./storage` and `./alerts`; this package owns what a
 * session *is*, how long each phase lasts, and how a run moves (`./machine`).
 */

import type { LiftClassification, SetStyle } from '@lifting-logbook/types';

/**
 * The four things a timed session counts down, as a value.
 *
 * `activation` is the pre-lift movement drawn from the program spec's own
 * `activation` column — see {@link TimerLiftPlan.activation}.
 *
 * A runtime array rather than a bare type union so that tests and the
 * dial-colour CI guard can iterate it: a fifth kind enters every per-kind table
 * automatically. The places that *switch* on a kind — `TimerDial`'s class map,
 * the badge / sub-label copy in `./labels`, and
 * `KIND_RANK` in `./anchor` (the order a set's phases are emitted in, which
 * re-anchoring depends on) — are exhaustive `Record<TimerPhaseKind, …>`
 * lookups, so a kind added here without an entry there is a compile error
 * rather than a phase that silently renders as a set (which is what their
 * earlier `kind === …` chains allowed). The rank's *value* is not compiler
 * checked; `anchor.test.ts` asserts every kind ranks distinctly.
 */
export const TIMER_PHASE_KINDS = ['prep', 'set', 'rest', 'activation', 'liftChange'] as const;

/**
 * What the `liftChange` kind is called wherever a lifter sees or hears it (#3064): the core labels
 * and speech, and the web settings panel. The kind and its settings key are stored (presets,
 * overrides, sounds, a run's anchor), so renaming either later needs a settings migration.
 */
export const LIFT_CHANGE_NAME = 'Lift change';

/** The things a timed session counts down. */
export type TimerPhaseKind = (typeof TIMER_PHASE_KINDS)[number];

/** A duration field on a preset, in whole seconds. */
export type TimerDurationField =
  | 'warmupSet'
  | 'workSet'
  | 'restWarmup'
  | 'restWork'
  | 'prep'
  | 'activation'
  | 'liftChange';

/** Every duration a preset carries, in seconds. */
export type TimerPresetDurations = Record<TimerDurationField, number>;

/**
 * One set of a lift, as the timer needs to see it.
 *
 * Deliberately its own type rather than `PlannedSet` from `apps/web` — the
 * dependency arrow points inward, so the web layer maps into this shape rather
 * than this package reaching outward for it.
 */
export interface TimerSetPlan {
  /**
   * Which duration field the set itself draws from.
   *
   * `activation` belongs only to the synthetic set the activation phase carries —
   * it never appears in {@link TimerLiftPlan.sets}, which the web layer maps from
   * `PlannedSet` (`'warmup' | 'work'` by construction).
   */
  type: 'warmup' | 'work' | 'activation';
  /** Display label, e.g. `Warm-up 1` or `Set 3`. */
  setLabel: string;
  /** Human-readable prescription, e.g. `135 lbs × 5`. Display only. */
  spec: string;
  /**
   * How the set goes on past its first stage (#1741), with {@link stages}. A rest-pause set's
   * mini-sets are timed as sets of their own, each after its stage rest; a drop set's drops follow
   * with no rest, so they stay inside the set's one phase.
   */
  setStyle?: SetStyle | undefined;
  /** The set's stages after its first (#1741), in order. Read only with {@link setStyle}. */
  stages?: TimerStagePlan[] | undefined;
}

/** One stage of a staged set after its first (#1741), as the timer needs to see it. */
export interface TimerStagePlan {
  /** Human-readable prescription, e.g. `185 lbs × 3`. Display only. */
  spec: string;
  /**
   * The rest before a rest-pause stage, in seconds; `DEFAULT_STAGE_REST_SECONDS` when absent. A
   * drop stage has none.
   */
  restSeconds?: number | undefined;
}

/** One lift and its sets, in the order they will be performed. */
export interface TimerLiftPlan {
  /** Lift name — also the key used to look up a per-lift override. */
  lift: string;
  /**
   * What the timer shows the lift as, `lift` when absent: a custom lift's name for its id, or a
   * catalog lift's name for its catalog id (#1811). Display only, so `lift` stays the key for
   * overrides, classification and the run's anchor. Read it through `liftLabel`.
   */
  name?: string | undefined;
  /**
   * Training role, when it is known — what the accessory rest context keys on.
   *
   * `undefined` means "no opinion", not "compound": a lift absent from both the
   * built-in catalog and the user's custom lifts simply falls through to the
   * preset. The web layer resolves this via `liftClassificationFor`; core never
   * looks it up itself, so a caller can also state it directly.
   */
  classification?: LiftClassification | undefined;
  /** Training-max caption, e.g. `Training max: 285 lbs`. Display only. Explicitly `| undefined` for exactOptionalPropertyTypes. */
  tm?: string | undefined;
  /**
   * Activation movement performed once before this lift's first timed set, e.g.
   * `Hip Airplane`. Absent means the lift has none, and no activation phase is
   * emitted for it.
   *
   * Carried on the *lift* rather than on a set because an activation movement is
   * not a set: it has no weight and no training max, so it does not fit the web
   * layer's TM-derived `PlannedSet`. This mirrors the design mockup's own shape,
   * where `kind` is a property of a lift.
   */
  activation?: string | undefined;
  /**
   * Durations this lift brings with it, ahead of every rung of the settings chain
   * (per-lift override, deload, accessory, preset). A focus lift carries its focus
   * block's own setup, set and rest times here (#1060): focus work runs on its own
   * timeline, so neither the program's deload week nor the lifter's preset applies
   * to it. Absent for a program lift, whose every duration resolves through
   * `resolveDuration` as before.
   */
  durations?: Partial<TimerPresetDurations> | undefined;
  /**
   * Whether the lift is done as intervals (#1556), as a timed barbell complex is: the rest
   * after each working set is fixed, so it hands over to the next set when it runs out rather
   * than counting up past zero (`behavior.countUp`).
   */
  intervals?: boolean | undefined;
  /**
   * Whether the lift runs on a work/rest timing (#2150): every working set is followed by its own
   * rest, even between the lifts of a group's round, and the rests between rounds move on by
   * themselves. Set with `intervals`; a timed complex sets `intervals` alone.
   */
  workRest?: boolean | undefined;
  /**
   * The group the lift is done in (#1744): a superset or circuit, by its label. The plan's lifts
   * with the same label are timed round by round from the first of them, each member's working set
   * *k* right after the one before it with no rest, and one rest after each round: the longest
   * work rest among the round's members. Their warm-ups come first, lift by lift, as usual. Absent
   * for a lift in no group; a label only one lift has groups nothing.
   */
  group?: string | undefined;
  /**
   * The seconds between round starts when the group is timed by interval (#2066), as its first lift
   * carries it: each round rests for what its sets leave of the interval, then hands over to the
   * next round. Absent for an untimed or capped group.
   */
  groupInterval?: number | undefined;
  sets: TimerSetPlan[];
}

/** Alert style fired at the end of a phase. */
export type TimerAlertMode = 'Both' | 'Beep' | 'Vibrate' | 'Silent';

/**
 * The synthesized sounds a lifter can pick for a phase (#1584). Generated in the
 * browser, so there are no audio files; `none` plays nothing.
 */
export const TIMER_SOUNDS = [
  'beep',
  'double-beep',
  'bell',
  'bell-2',
  'bell-3',
  'chime',
  'buzzer',
  'whistle',
  'tick',
  'none',
] as const;

/** One of {@link TIMER_SOUNDS}. */
export type TimerSound = (typeof TIMER_SOUNDS)[number];

/**
 * How timer sounds share the phone's audio with music (#1584), set through
 * `navigator.audioSession.type` where the browser has it (Safari):
 *
 * - `mix` (`ambient`): plays over music; muted by the iPhone silent switch.
 * - `duck` (`transient`): lowers music while a cue plays; muted on silent.
 * - `through` (`playback`): plays with the silent switch on, but pauses music.
 */
export const TIMER_AUDIO_SESSIONS = ['mix', 'duck', 'through'] as const;

/** One of {@link TIMER_AUDIO_SESSIONS}. */
export type TimerAudioSession = (typeof TIMER_AUDIO_SESSIONS)[number];

/**
 * What the timer says as a phase starts (#2712): `name`, the phase alone ("Rest", "Set 2"), or
 * `full`, the phase and what it holds ("Rest, 2 minutes", "Squat, Set 2, 180 lbs for 10").
 */
export const TIMER_SPEECH = ['name', 'full'] as const;

/** One of {@link TIMER_SPEECH}. */
export type TimerSpeech = (typeof TIMER_SPEECH)[number];

/**
 * The voice the timer speaks with (#3396), by the id its platform gives it: the browser's
 * `voiceURI` on the web, `expo-speech`'s `identifier` on the phone. The two lists share no ids, so
 * each app keeps its own choice in the one settings blob. `''` is Automatic: a male voice where one
 * is known, else the platform's default (see `pickTimerVoice`). A stored id the device doesn't
 * have reads as Automatic there, so a choice made on one computer never silences another.
 */
export interface TimerVoiceChoice {
  web: string;
  phone: string;
}

/** What one phase kind sounds like (#1584). */
export interface TimerPhaseSound {
  /** Played when a phase of this kind reaches zero. */
  end: TimerSound;
  /** Played once per second during the countdown. */
  tick: TimerSound;
  /** Seconds of countdown ticks before the phase ends; 0 is off. */
  countdown: number;
}

/** Non-duration behavior flags. */
export interface TimerBehavior {
  alert: TimerAlertMode;
  /**
   * Per phase kind: its countdown and the sounds it makes. Keyed by the phase that
   * *ends*, so "rest is over" sounds at 0:00 even while rest counts up past zero.
   */
  sounds: Record<TimerPhaseKind, TimerPhaseSound>;
  /** Played when the last phase of the session ends, in place of that phase's end sound. */
  done: TimerSound;
  /** Master volume for every sound, 0–100. */
  volume: number;
  /** How sounds share the phone's audio with music; see {@link TimerAudioSession}. */
  audioSession: TimerAudioSession;
  /** Say each phase aloud as it starts (#2712). Follows the alert mode and volume, as a sound does. */
  speak: boolean;
  /** What is said: the phase's name, or the phase and what it holds; see {@link TimerSpeech}. */
  speech: TimerSpeech;
  /** The voice that says it, chosen apart on the web and on the phone; see {@link TimerVoiceChoice}. */
  voice: TimerVoiceChoice;
  /** The phase's end sound still plays before the voice; off, the voice takes its place. */
  keepBeep: boolean;
  /** Rest keeps counting past zero instead of auto-starting the next set. */
  countUp: boolean;
  /** Hold a screen wake lock while a run is active. */
  awake: boolean;
  /** Warm-ups run untimed — no prep, set, or rest phase is emitted for them. */
  skipWarmups: boolean;
  /**
   * Seconds timed between the lifts of a superset or circuit round (#1886), for moving between
   * stations; 0, the default, goes straight to the next lift's prep. Not after a round's last lift,
   * which rests the round's rest.
   */
  groupGap: number;
  /**
   * The lift change before each lift's first set (#3064) waits for a tap at 0:00, counting up, rather
   * than moving on to Prepare by itself; off by default.
   */
  liftChangeWaits: boolean;
  /**
   * While a run is active, a phone notification names the phase and when it ends, with Pause or
   * Resume and Skip (#3081). On by default; the browser's permission is asked at the first Start.
   */
  notify: boolean;
}

/**
 * Duration overrides that apply to a *situation* rather than to one named lift.
 *
 * Deload is a manual week-scoped toggle; accessory is keyed off the lift's own
 * {@link TimerLiftPlan.classification}, so its toggle says whether the rule is in
 * force, not which lifts it hits. Deload outranks accessory — a deload week is
 * the more specific, deliberately-entered state.
 */
export interface TimerContext {
  deloadOn: boolean;
  deload: Partial<TimerPresetDurations>;
  /** Whether accessory lifts take their own shorter durations. */
  accessoryOn: boolean;
  /** Applied to a lift whose `classification` is `accessory`, while `accessoryOn`. */
  accessory: Partial<TimerPresetDurations>;
}

/**
 * Reminders for a workout left unfinished (#3395): started (a set logged) but not
 * finished (no Finish workout or End workout). Kept in the timer settings so both
 * apps share them offline; times are local `HH:MM`, 24-hour. The web shows a
 * banner and, at the run's end, a notification; the phone schedules local
 * notifications at `morning` the next day and at `evening` before the next
 * scheduled workout.
 */
export interface TimerReminders {
  on: boolean;
  morning: string;
  evening: string;
}

/** The complete persisted settings blob (`ll.timer.v1`). */
export interface TimerSettings {
  /** Key into `presets`. */
  preset: string;
  presets: Record<string, TimerPresetDurations>;
  /** Per-lift duration overrides, keyed by lift name. */
  overrides: Record<string, Partial<TimerPresetDurations>>;
  context: TimerContext;
  behavior: TimerBehavior;
  reminders: TimerReminders;
}

/** One entry in the built session queue. */
export interface TimerPhase {
  kind: TimerPhaseKind;
  /** Phase label shown on the dial, e.g. `Prepare`, `Working set`, `Rest`. */
  label: string;
  /** Duration in seconds, already resolved through the override chain. */
  dur: number;
  lift: string;
  /** Carried down from {@link TimerLiftPlan.name}. Display only. */
  name?: string | undefined;
  tm?: string | undefined;
  /** The set this phase belongs to. */
  set: TimerSetPlan;
  /**
   * Index into the flat set list this phase belongs to — what the detail page
   * uses to mark rows active/done without comparing object identity.
   */
  setIndex: number;
  /**
   * Position of the lift occurrence this phase belongs to in the plan — the
   * first half of its shape-stable identity (see {@link TimerPhaseKey}).
   * Positional, never the name: the same lift can appear twice in one workout.
   */
  liftIndex: number;
  /**
   * Position of this phase's set within its lift's *full* set list, warm-ups
   * included — so, unlike `setIndex`, it does not renumber when `skipWarmups`
   * toggles. `-1` for an activation, which precedes every set of its lift.
   */
  setOrdinal: number;
  /** The next *set* phase after this one, for "Up next: …" copy. `null` at the end. */
  next: {
    lift: string;
    name?: string | undefined;
    setLabel: string;
    spec: string;
    /** The next set's `setIndex`, so a rest can mark the set it leads to (#1921). */
    setIndex: number;
    /** The next set's `liftIndex`. */
    liftIndex: number;
  } | null;
  /**
   * Set on an interval rest (see {@link TimerLiftPlan.intervals}) and on a rest-pause set's stage
   * rest (#1741): the timer moves on when it runs out, whatever `behavior.countUp` says.
   */
  autoAdvance?: true;
  /**
   * Which stage of a rest-pause set the phase belongs to (#1741), from 1 for the first mini-set
   * after the set's own; absent on the set's own phases. A mini-set's `set` phase carries its
   * stage, and so does the rest after it, so the phases of one set stay in emission order under
   * {@link TimerPhaseKey}.
   */
  stage?: number;
  /**
   * Set on a rest-pause set's stage rest (#1741): the rest before a mini-set, after which the set
   * goes on, as against the set's own rest, which finishes it. Not part of {@link TimerPhaseKey}.
   */
  stageRest?: true;
  /**
   * Where a grouped lift's phase falls (#1744), absent for a lift in no group: `lead` is the
   * position of the group's first lift in the plan, which the whole group is timed at, and `round`
   * the working set's round, from 1, or 0 for a warm-up. Part of {@link TimerPhaseKey}'s order.
   */
  lead?: number;
  round?: number;
  /** A grouped lift's group, "Superset A", and its number of rounds (#1876); absent for a lift in no group. */
  groupTitle?: string;
  rounds?: number;
  /** A grouped lift's group's lifts, "Squat + Deadlift", which a round's rest names (#1886). */
  groupLifts?: string;
  /**
   * Set on the rest between two lifts of a round (#1886, `behavior.groupGap`), as against the
   * round's own rest after its last lift. It moves on by itself, as `autoAdvance` says.
   */
  groupGap?: true;
  /**
   * Set on a lift change phase (#3064) when `behavior.liftChangeWaits` is on: at 0:00 it counts up until
   * the lifter goes on, as a rest does with `countUp`. Unlike `countUp`, which the machine reads at
   * each tick, it is set when the queue is built, so the machine needs no setting for one phase; a
   * change to the toggle reaches a run through the queue rebuild a settings change already causes.
   * A lift change that loses the flag after 0:00 would then be dated from when it ran out, so the
   * web hook moves it on at once when the toggle goes off (`useWorkoutTimer`, as `setAutoNextSet`
   * does for a rest).
   */
  waitsForTap?: true;
}

/**
 * Shape-stable identity of a phase in the session queue.
 *
 * A queue index is not one: toggling `skipWarmups`, or moving `prep` or
 * `activation` across zero, changes how many phases each set expands to and
 * renumbers everything after it. `setIndex` is not one either — it addresses
 * the *timed* set list, which is exactly what `skipWarmups` renumbers. What
 * survives every rebuild is *position in the plan*: which lift occurrence
 * (`liftIndex`), which of its sets (`setOrdinal`, counted over the lift's full
 * set list), and which of that set's phases (`kind`). See `./anchor` for the
 * ordering and re-anchoring helpers built on it.
 */
export interface TimerPhaseKey {
  liftIndex: number;
  setOrdinal: number;
  kind: TimerPhaseKind;
  /**
   * The rest-pause stage the phase belongs to ({@link TimerPhase.stage}), ordered after
   * `setOrdinal` and before `kind`; absent for a set's own phases and on a key persisted before
   * stages were timed (#1741).
   */
  stage?: number;
  /**
   * A grouped lift's place in the order ({@link TimerPhase.lead}, {@link TimerPhase.round}, #1744):
   * a group is ordered at its first lift's position, then by round, then by lift. Absent for a
   * lift in no group, and on a key persisted before groups were timed, which orders as its own
   * position and round 0. Not part of a phase's identity: the same set keeps its key's
   * `liftIndex`, `setOrdinal`, `stage` and `kind` whether or not it is grouped.
   */
  lead?: number;
  round?: number;
  /**
   * The lift's name — a sanity check, not part of the ordering. Position alone
   * would alias silently if the plan were reordered under a live run (a lift
   * inserted or removed ahead of the current one in the program editor); a
   * positional hit whose name differs is treated as "this plan is not the one
   * the run was anchored in" rather than resumed on someone else's set.
   */
  lift: string;
}

/**
 * A run in progress.
 *
 * `startedAt` / `pausedAt` are epoch milliseconds and `pausedMs` is accumulated
 * paused time, so elapsed is always a wall-clock subtraction rather than a sum
 * of ticks — see {@link elapsedSeconds}. That is what keeps the countdown honest
 * across a locked phone or a throttled background tab.
 */
export interface TimerRunState {
  /**
   * Index into the queue — a *cache* of where {@link TimerRunState.on} sits in
   * the queue as currently built. Re-derived from `on` whenever the queue is
   * rebuilt; never the source of truth for which phase the run is on.
   */
  idx: number;
  /**
   * The phase the run is on, by shape-stable identity. This is what survives a
   * queue rebuild — on this route, the other route, or a fresh mount whose
   * persisted settings build a different shape than the defaults did — where a
   * bare index would silently point at a different phase (issue #980).
   */
  on: TimerPhaseKey;
  /**
   * The phase the lifter started the run at: Start timed workout's first phase, or the set a ▶
   * jumped to, moved back when Previous steps before it. The sets before it weren't done by the
   * timer, so a list ticks only the sets from here to where the run is (#2731). Absent on a run
   * saved before it, which ticks from the first set as before.
   */
  startedFrom?: TimerPhaseKey;
  startedAt: number;
  /** Total milliseconds spent paused across every pause so far. */
  pausedMs: number;
  /** Epoch ms the current pause began, or `null` when running. */
  pausedAt: number | null;
  /** Seconds added or removed by ±30s. Applies to rest phases only. */
  bonus: number;
  /** Workout this run belongs to — a run is never restored onto another workout. */
  workout: TimerWorkoutKey;
  /**
   * Each lift's classification, keyed by lift name, as it resolved when this run
   * started — snapshotted via {@link snapshotClassifications} and reapplied via
   * {@link applyClassifications}.
   *
   * The logger and the workout-detail dock each resolve a custom lift's
   * classification independently (their own `fetchCustomLifts()` call, bounded
   * and caught so neither a failure nor a slow response can hold up a timer).
   * Without this, the same in-flight rest could end at a different time on each
   * surface — 4:00 on one, 1:30 on the other — for a lift one route classified
   * as an accessory and the other, mid-degrade, did not. Pinning the answer here
   * once, at the moment the run begins, means every later queue rebuild — on
   * either route, and including a mid-session reclassification of a custom lift
   * — reapplies the *same* answer rather than whatever this mount resolved on
   * its own. A lift absent from the map (new to the plan since the run started,
   * or the run was persisted before this field existed) falls through to
   * whatever the reapplying route resolves itself — see `applyClassifications`.
   *
   * `null`, not `undefined`, is how a pinned "no opinion" is stored: this field
   * round-trips through `JSON.stringify` on every persist (see `saveRun` in `./storage`),
   * which drops an `undefined`-valued key outright but keeps a `null`-valued one.
   * A map entry that used `undefined` for "pinned, but this lift isn't
   * classified" would vanish across that round trip — indistinguishable from "no
   * pin was ever recorded" — silently reopening the exact cross-route
   * disagreement this field exists to close, specifically for whichever lift the
   * *first* route to start the run couldn't classify. `null` survives the round
   * trip, so "pinned to no opinion" and "no pin recorded" (key absent) stay
   * distinguishable — see `applyClassifications`, which maps a stored `null`
   * back to `undefined` on `TimerLiftPlan.classification`.
   */
  classifications: Record<string, LiftClassification | null>;
}

/** Identity of the workout a persisted run belongs to. */
export interface TimerWorkoutKey {
  program: string;
  macrocycleNum: number;
  workoutNum: number;
  /**
   * The macrocycle's stable id (#1198). When both keys carry one, it decides the match
   * instead of `macrocycleNum`, so a run follows its macrocycle through a renumbering.
   */
  macrocycleId?: string;
}
