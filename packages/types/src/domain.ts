/** Classification of a lift by primary training role. */
export type LiftClassification = 'compound' | 'accessory';

/**
 * Movement pattern tags used to classify a lift.
 * Tags combine to describe a pattern — e.g., push + vertical = overhead press pattern.
 */
export type MovementTag = 'push' | 'pull' | 'vertical' | 'horizontal' | 'hinge' | 'carry' | 'squat';

/**
 * Anatomical joint actions a lift drives. An axis orthogonal to {@link MovementTag}
 * (a kinesiological pattern) and {@link LiftClassification} (a training role).
 */
export type JointAction =
  | 'flexion'
  | 'extension'
  | 'internal-rotation'
  | 'external-rotation'
  | 'abduction'
  | 'adduction';

/**
 * Movement complexity: single-joint (`simple`) vs multi-joint (`compound`).
 *
 * NOTE: deliberately distinct from {@link LiftClassification}. Complexity describes the
 * *mechanics* (how many joints move); classification describes the *training role*
 * (`compound` primary vs `accessory`). A Goblet Squat is movement-`compound` (knees + hips)
 * yet role-`accessory`. Both axes are kept independently.
 */
export type MovementComplexity = 'simple' | 'compound';

/**
 * Combined movement description for a lift: pattern + joint actions + complexity.
 * Preconfigured for catalog entries and editable for custom lifts.
 *
 * See {@link MovementComplexity} for why `complexity` is not the same as
 * {@link LiftClassification}.
 */
export interface MovementProfile {
  /** Movement pattern tags (e.g. push + vertical). Formerly `Lift.movementTags`. */
  patterns: MovementTag[];
  /** Anatomical joint actions driven by the lift. */
  jointActions: JointAction[];
  /** Single- vs multi-joint mechanics. */
  complexity: MovementComplexity;
}

/**
 * Muscle groups used to count weekly set volume, ordered upper → lower body.
 *
 * The granularity follows the groups hypertrophy volume guidance is written for: the
 * shoulder splits into front, side and rear delts and the back into lats, upper back,
 * traps and lower back, because those regions answer to different movements — a program
 * can press heavily and still give the side delts almost no direct work. See ADR-036.
 */
export const MUSCLE_GROUPS = [
  'Chest',
  'Front Delts',
  'Side Delts',
  'Rear Delts',
  'Triceps',
  'Biceps',
  'Forearms',
  'Lats',
  'Upper Back',
  'Traps',
  'Lower Back',
  'Core',
  'Quads',
  'Hamstrings',
  'Glutes',
  'Adductors',
  'Calves',
] as const;

export type MuscleGroup = (typeof MUSCLE_GROUPS)[number];

/**
 * The muscles a lift trains, for weekly set counts: a working set counts 1 toward each
 * `primary` muscle and ½ toward each `secondary` one (the "fractional" counting method —
 * see ADR-036). A muscle appears in one list, never both.
 */
export interface MuscleTargets {
  primary: readonly MuscleGroup[];
  secondary: readonly MuscleGroup[];
}

/**
 * A short how-to video for a lift, picked by hand for the catalog (#2284). The app links to
 * it and never embeds it, so `url` opens outside the app.
 */
export interface LiftDemo {
  /** An https YouTube watch, Shorts or youtu.be URL. */
  url: string;
  /** The channel or organisation, named in the link's accessible name. */
  source: string;
  /** The video's length in seconds: at most 120. */
  durationSec: number;
}

/** A first-class exercise domain object. */
export interface Lift {
  id: string;
  name: string;
  classification: LiftClassification;
  /** Combined pattern + joint-action + complexity profile. */
  movementProfile: MovementProfile;
  /** True when body weight contributes to the total load (e.g. chin-ups, dips). */
  isBodyweightComponent?: boolean;
  /** True for user-created lifts; absent/false for built-in catalog entries. */
  isCustom?: boolean;
}

/**
 * A user-created lift. Persisted per user and resolved alongside the built-in
 * catalog (custom entries take precedence). `id` is a stable uuid (the REST key),
 * independent of `name` so a lift can be renamed without breaking references.
 */
export interface CustomLift extends Lift {
  userId: string;
  isCustom: true;
  createdAt: Date;
  /** Set once the lifter deletes the lift; the row stays so its name still resolves (#1137). */
  archivedAt?: Date;
}

/**
 * What a modification does to training maxes: `none` plans from the lift's max and moves no max,
 * `lift` counts toward the lift's max, and `own` plans from and moves a max of its own.
 */
export const LIFT_MODIFICATION_MAX_MODES = ['none', 'lift', 'own'] as const;

export type LiftModificationMaxMode = (typeof LIFT_MODIFICATION_MAX_MODES)[number];

/**
 * A change to how a lift is performed, such as Wide grip on Cable Curl. The set stays a set of
 * that lift, and records which modifications were on. See ADR-041.
 */
export interface LiftModification {
  id: string;
  userId: string;
  /** The lift's id: a catalog id, or a custom lift's uuid. */
  lift: string;
  name: string;
  description: string;
  maxMode: LiftModificationMaxMode;
  /** True when a set that has it on records an amount, such as a vest's pounds or a chain's weight (#2156). */
  takesAmount: boolean;
  /** The amount the logger offers when no earlier set had one; null for none. Only with `takesAmount`. */
  defaultAmount: number | null;
  /** Set when a delete finds a logged set still naming it. */
  archivedAt: Date | null;
  createdAt: Date;
}

/** One lift of a barbell complex and its reps in each round (#1495). */
export interface ComplexComponent {
  /**
   * The lift as a program row names it: a catalog lift by its name, a custom lift by its id, so a
   * rename keeps the component and its training max is found where the lift's own max is stored.
   */
  lift: string;
  reps: number;
}

/** The bounds a complex definition is held to, by the API and the editor (#1495). */
export const COMPLEX_LIMITS = {
  MAX_NAME_LENGTH: 100,
  MIN_COMPONENTS: 2,
  MAX_COMPONENTS: 10,
  MAX_REPS: 100,
  /** The longest work or rest interval, in seconds (#1556). */
  MAX_INTERVAL_SECONDS: 600,
  /**
   * The most rounds an interval complex can plan (#1556): as many as a complex of
   * `MIN_COMPONENTS` lifts can log, since each round takes a set number per lift and set numbers
   * stop at 50. A complex of more lifts has room for fewer (`maxComplexRounds` in core).
   */
  MAX_ROUNDS: 25,
  /** The highest training max a complex can have of its own, in lbs (#1571): a lift's max's bound. */
  MAX_TRAINING_MAX: 10000,
} as const;

/**
 * How a complex is timed as intervals (#1556): each round's work lasts `workSeconds`, a rest of
 * `restSeconds` follows it, for at most `rounds` rounds. The workout timer counts these in place of
 * the lifter's preset set and rest times.
 */
export interface ComplexInterval {
  workSeconds: number;
  restSeconds: number;
  rounds: number;
}

/**
 * How a program group is timed (#2064, docs/proposals/2026-12-10-timed-groups.md):
 *
 * - `cap`: the members are done in turn, round after round, until `seconds` run out. There is no
 *   set count; each member logs as many sets as fit.
 * - `interval`: a round starts every `seconds`, for `rounds` rounds. Each member does its planned
 *   reps in each round, and the rest of the interval is rest.
 *
 * - `workrest` (#2150): `rounds` rounds of `workSeconds` of work then `restSeconds` of rest, for
 *   each member in turn, Tabata-style. The one kind a group of one lift may have.
 *
 * A spec file writes it as `cap 15m`, `cap 90s`, `every 60s x10` or `20s on 10s off x8` (core
 * `formatGroupTiming`).
 */
export type GroupTiming =
  | { kind: 'cap'; seconds: number }
  | { kind: 'interval'; seconds: number; rounds: number }
  | { kind: 'workrest'; workSeconds: number; restSeconds: number; rounds: number };

/**
 * What a program's warm-up percentages are of (#2697): the day's top working set (the row's load,
 * the max × Load %), or the lift's training max. One value for the whole program; unset is the top
 * set, which is what every warm-up planned before the setting existed.
 */
export const WARM_UP_BASES = ['top_set', 'training_max'] as const;
export type WarmUpBasis = (typeof WARM_UP_BASES)[number];

/**
 * The bounds a group timing is held to (#2064). A cap runs from 1 to 60 minutes; an interval and
 * its rounds reuse the complex limits (`COMPLEX_LIMITS.MAX_INTERVAL_SECONDS`, `MAX_ROUNDS`), and so
 * do a work/rest timing's work, its rest and its rounds (#2150), as a timed complex's do.
 */
export const GROUP_TIMING_LIMITS = {
  MIN_CAP_SECONDS: 60,
  MAX_CAP_SECONDS: 3600,
  MAX_INTERVAL_SECONDS: COMPLEX_LIMITS.MAX_INTERVAL_SECONDS,
  MAX_ROUNDS: COMPLEX_LIMITS.MAX_ROUNDS,
} as const;

/**
 * A barbell complex (#1495): several lifts done back to back with one bar and one weight. A
 * program row plans one by naming it `complex:<id>`, at a percentage of its lowest component max.
 * See docs/proposals/2026-11-27-barbell-complexes.md.
 */
export interface BarbellComplex {
  id: string;
  userId: string;
  name: string;
  /** In the order they are done. */
  components: ComplexComponent[];
  /** Its interval timing, or `null` for a complex timed like any lift. */
  interval: ComplexInterval | null;
  /**
   * Its own training max in lbs (#1571), or `null` to plan from its weakest component's max. Set
   * only by the lifter: no logged set changes it.
   */
  trainingMax: number | null;
  createdAt: Date;
}

/**
 * The bounds a saved superset or circuit is held to, by the API, the import and the editor
 * (#1742). A program group has no limit of its own, so a saved group takes a complex's.
 */
export const SAVED_GROUP_LIMITS = {
  MAX_NAME_LENGTH: COMPLEX_LIMITS.MAX_NAME_LENGTH,
  /** Two lifts make a superset, three or more a circuit, as a program group's rows do (#1739). */
  MIN_LIFTS: 2,
  MAX_LIFTS: COMPLEX_LIMITS.MAX_COMPONENTS,
} as const;

/**
 * A saved superset or circuit (#1742): a name and two or more lifts done in turn, round by round,
 * each lift at its own weight from its own max. Two lifts are a superset and three or more a
 * circuit, so the kind isn't stored. See docs/proposals/2026-12-06-grouped-and-staged-sets.md.
 */
export interface SavedGroup {
  id: string;
  userId: string;
  name: string;
  /**
   * The lifts in the order they are done, each stored as a complex component's lift is: a catalog
   * lift by its name, a custom lift by its id.
   */
  lifts: string[];
  createdAt: Date;
}

/** The bounds a proposed addition is held to, by the API and the editor (#2853). */
export const PROPOSED_ADDITION_LIMITS = {
  /** As long as a lift name or custom-lift id any other lift field takes. */
  MAX_LIFT_LENGTH: 100,
  MAX_NOTE_LENGTH: 500,
  /** Entries one lifter can keep: a list of ideas, not a log. */
  MAX_ENTRIES: 100,
} as const;

/**
 * A lift the lifter might add to a program, kept apart from any program's plan (#2846): nothing
 * that plans, logs or counts training reads it. See docs/proposals/2026-12-23-proposed-additions.md.
 */
export interface ProposedAddition {
  id: string;
  userId: string;
  /** A catalog lift by its name, a custom lift by its id, as a saved group stores its lifts. */
  lift: string;
  /** The custom program it would go in, or null for none or a program deleted since. */
  programId: string | null;
  /** The program editor's 1-based day number; null when `programId` is. */
  day: number | null;
  note: string | null;
  createdAt: Date;
  updatedAt: Date;
}

/** A program-day group's member (#1743): a lift, and which occurrence of it on the day. */
export interface ProgramDayGroupLift {
  /** Stored as a complex component's lift is: a catalog lift by its name, a custom lift by its id. */
  lift: string;
  /** Which occurrence of the lift on the day, from 0, present only above 0 (#1027, #1637). */
  occurrence?: number;
}

/**
 * A superset or circuit the lifter made for every workout on one day of a program (#1743): the
 * program, the day's `offset` in its week, and two or more members. The workout response groups
 * the members a workout has, after its swaps and removes, and letters the group itself, so no label
 * is stored. See docs/proposals/2026-12-06-grouped-and-staged-sets.md.
 */
export interface ProgramDayGroup {
  id: string;
  userId: string;
  program: string;
  offset: number;
  lifts: ProgramDayGroupLift[];
  createdAt: Date;
}

/**
 * A lifter's own spelling of a lift (#1574): import resolves `name` to the lift `liftId` names, so a
 * sheet mapped once at Review needs no mapping the next time. `liftId` is a catalog id or one of the
 * lifter's custom lift ids; an alias whose custom lift was deleted since resolves nothing.
 */
export interface LiftAlias {
  id: string;
  userId: string;
  name: string;
  liftId: string;
  createdAt: Date;
}

/**
 * A named lift. Typed as a branded string so new lifts can be added without
 * a code change, while still enabling autocomplete from LIFT_NAMES.
 */
export type LiftName = string & {};

/**
 * The 12 preset names the built-in programs started with. Lift pickers offer them first, but
 * what a picker offers is core's `PICKER_LIFT_NAMES`, which adds every other catalog lift (#2117).
 */
export const LIFT_NAMES = [
  // 5/3/1 big four
  'Squat',
  'Bench Press',
  'Deadlift',
  'Overhead Press',
  // RPT primary
  'Barbell Row',
  'Chin-up',
  // RPT accessory
  'Cable Curls',
  'Calf Raise',
  'Dips',
  // Balance / lagging body parts
  'Face Pulls',
  'Cable Lat Raise',
  'Upright Row',
] as const satisfies LiftName[];

/** Unit of measurement for weights. */
export type WeightUnit = 'lbs' | 'kg';

/**
 * `T` as it crosses the wire: each top-level `Date` field becomes its ISO 8601 string. A `Date`
 * nested in an object or array stays `Date`; none of the types it's used on has one. The API's
 * response types are built from the domain types with it, so a field added to one can't be missed
 * in the other (#987).
 */
export type Serialized<T> = { [K in keyof T]: SerializedValue<T[K]> };

type SerializedValue<V> = V extends Date ? string : V;

/**
 * How a set continues past its first stage (#1738): a `drop` set goes on at lower weights with no
 * rest, a `rest_pause` set (myo-reps and cluster sets too) at the same weight after short rests.
 * See docs/proposals/2026-12-06-grouped-and-staged-sets.md.
 */
export const SET_STYLES = ['drop', 'rest_pause'] as const;
export type SetStyle = (typeof SET_STYLES)[number];

/** One stage of a staged set after its first, which is the set's own weight and reps (#1738). */
export interface SetStage {
  weight: number;
  reps: number;
  /** The rest before this stage, in seconds: a rest-pause stage's. A drop stage has none. */
  restSeconds?: number;
}

/** The most modifications a set, or a program slot's start-on list, can have: a bug catcher, as no set has 20 on. The API and the imports both hold to it (#1931). */
export const MAX_SET_MODIFICATIONS = 20;

/** The bounds a set's group label and stages are held to, by the API and import (#1738). */
export const SET_STRUCTURE_LIMITS = {
  /** A group label is short: the logger writes `A`, `B`, …; an import keeps its sheet's own. */
  MAX_GROUP_LENGTH: 20,
  /** The most stages after the first one set can have. */
  MAX_STAGES: 10,
  /** The longest rest before a rest-pause stage, in seconds. */
  MAX_STAGE_REST_SECONDS: 600,
  /** The largest cut a planned drop stage makes, as a whole percentage of the stage before it (#1740). */
  MAX_DROP_PCT: 90,
  /** A planned rest-pause stage's rest when the program leaves it blank, in seconds (#1740). */
  DEFAULT_STAGE_REST_SECONDS: 15,
} as const;

/**
 * How a planned staged set moves the max (#1740): `first` reads its first stage alone, as any set
 * is read, and `all` needs every planned stage logged with at least its planned reps too.
 */
export const STAGE_RULES = ['first', 'all'] as const;
export type StageRule = (typeof STAGE_RULES)[number];

/**
 * A program row's plan for its last working set (#1740): a drop or rest-pause set of `stages`
 * stages after the first. See docs/proposals/2026-12-06-grouped-and-staged-sets.md.
 */
export interface LastSetPlan {
  style: SetStyle;
  /** How many stages follow the first, 1 to {@link SET_STRUCTURE_LIMITS.MAX_STAGES}. */
  stages: number;
  /** The reps each later stage aims for; null for as many as possible. */
  reps: number | null;
  /** A drop stage's cut from the stage before it, as a whole percentage (20 is 20%). Drop only. */
  dropPct?: number;
  /** The rest before each rest-pause stage, in seconds. Rest-pause only. */
  restSeconds?: number;
  rule: StageRule;
}

/** A stage a plan gives a set after its first (#1740): its weight, its reps (null for as many as possible), and a rest-pause stage's rest. */
export interface PlannedStage {
  weight: number;
  reps: number | null;
  restSeconds?: number;
}

/** A logged set: one entry of a workout's lift log. */
export interface LiftRecord {
  program: string;
  macrocycleNum: MacrocycleNumber;
  workoutNum: number;
  date: Date;
  lift: LiftName;
  /**
   * Which occurrence of `lift` in its workout the set belongs to, from 0; absent
   * means 0. A program can plan one lift twice in a day, and each occurrence logs
   * its own sets (#1027). It is the occurrence's identity, not its position: see
   * `PlannedLift.occurrence` (#1637).
   */
  occurrence?: number;
  setNum: number;
  weight: number;
  reps: number;
  notes: string;
  /**
   * The ids of the lift modifications on for this set; absent means none. Not part of the
   * natural key or public id: it is still set N of this lift (ADR-041).
   */
  modifications?: string[];
  /**
   * The amount each of those modifications carried on this set, by modification id, such as 20 for
   * a 20 lb vest. Only ids in `modifications` whose modification takes an amount. It sits beside
   * `weight` and never enters it, or any max, estimate, PR or volume (ADR-041 amendment, #2156).
   */
  modificationAmounts?: Record<string, number>;
  /**
   * The barbell complex this set was done in, by name; absent for an ordinary set (#1494). A
   * complex set never moves or estimates a training max (`movesLiftMax`).
   */
  complex?: string;
  /** Which round of {@link complex} the set belongs to, from 1; absent when the source doesn't say. */
  complexRound?: number;
  /**
   * The group of the day the set was done in, by its label (`A`, `B`, …): a superset or circuit,
   * whose lifts are done in turn round by round (#1738). Every set of the group in one workout
   * carries the same label. A grouped set is an ordinary set of its lift: it moves maxes as any
   * set does. Absent for a set done on its own.
   */
  setGroup?: string;
  /**
   * How the set continued past its first stage (#1738), with {@link stages}; absent for a set of
   * one stage. `weight` and `reps` are the first stage, which is what every max reads.
   */
  setStyle?: SetStyle;
  /**
   * The stages after the first, in order, present exactly when {@link setStyle} is. They never
   * move or estimate a training max; they count toward volume.
   */
  stages?: SetStage[];
  /**
   * The set never moves a training max, the lift's or a modification's own (#1578): an extra set
   * past the plan, a set of a lift added for the day, or a set whose max the lifter decided at
   * Finish workout. It still counts for PRs and volume, and still informs a missing max's
   * estimate. Absent means false.
   */
  holdsMax?: boolean;
  /**
   * The set was logged after its group's time cap ran out (#2066): kept, but outside the zone, so
   * the density progression doesn't count its reps. Absent means false.
   */
  overTime?: boolean;
  /**
   * The weight the plan had for the set when it was logged, in the terms {@link weight} is in: the
   * added load for a bodyweight lift (#1609). Finish workout's max reset compares the set with it
   * rather than with a plan rebuilt from today's max and body weight. Absent for a set with no plan
   * slot (an extra set, a lift added for the day), an imported set, and one logged before it existed.
   */
  plannedWeight?: number;
  /**
   * The body weight, in lbs, that the workout logger subtracted to store {@link weight} as the added
   * load alone (#1613). It logs a bodyweight lift's program set this way whenever it has a body
   * weight. A bodyweight lift's max and plan are in total load, so the total is `weight` plus this.
   * Absent when `weight` is the whole load: an imported set, a complex or non-cycle set, and a focus
   * set, which the logger logs whole.
   */
  loggedBodyWeight?: number;
}

/** A lift's current training max. */
export interface TrainingMax {
  dateUpdated: Date;
  lift: LiftName;
  weight: number;
}

/** A computed training-max update that would reduce the current max, so it needs the lifter's review. */
export interface MaxReductionFlag {
  lift: LiftName;
  currentWeight: number;
  proposedWeight: number;
  /** Set when the max is a modification's own (#1153); `lift` is then the set's lift. */
  modificationId?: string;
}

/** A lifter's strength goal for one lift. */
export interface StrengthGoalEntry {
  lift: string;
  goalType: 'absolute' | 'relative';
  target?: number;
  unit: WeightUnit;
  ratio?: number;
  updatedAt: Date;
}

export type TrainingMaxHistorySource = 'test' | 'program';

/** One entry in a lift's training-max history. */
export interface TrainingMaxHistoryEntry {
  id: string;
  lift: LiftName;
  weight: number;
  reps: number;
  date: Date;
  isPR: boolean;
  source: TrainingMaxHistorySource;
  goalMet: boolean;
  /**
   * Set on an entry for a modification's own max (#1153). The history reads leave these out, so a
   * lift's history is the lift's max alone.
   */
  modificationId?: string;
}

/** A weigh-in: the lifter's body weight on one date. A lifter has at most one per date. */
export interface BodyWeightEntry {
  date: Date;
  weight: number;
  unit: WeightUnit;
}

/** Week number within a training macrocycle (1-based). */
export type WeekNumber = number;

export const WEEK_TYPES = ['training', 'test', 'deload'] as const;

/** Declares the character of a training week. */
export type WeekType = (typeof WEEK_TYPES)[number];

/**
 * Macrocycle number within a training program.
 * 1-indexed: the first macrocycle is macrocycle 1.
 */
export type MacrocycleNumber = number;

/**
 * How a macrocycle ended, or that it hasn't. `unknown` is a macrocycle stored before the
 * `macrocycle` table existed, whose ending nothing recorded. See ADR-042.
 */
export const MACROCYCLE_STATUSES = ['completed', 'abandoned', 'overran', 'in-progress', 'unknown'] as const;

export type MacrocycleStatus = (typeof MACROCYCLE_STATUSES)[number];

/**
 * Where a macrocycle came from: `live` was started in the app, `imported` came from a file
 * through the Assign step and is read-only, `legacy` predates the table or came from a file
 * number with no Assign step, and `non-cycle` holds workouts outside any plan. See ADR-042.
 */
export const MACROCYCLE_ORIGINS = ['imported', 'live', 'legacy', 'non-cycle'] as const;

export type MacrocycleOrigin = (typeof MACROCYCLE_ORIGINS)[number];

/**
 * The reserved program id a non-cycle workout's sets are stored under: training outside any
 * plan, in one `macrocycle` row numbered 1 with origin `non-cycle` (proposal 2026-11-06,
 * decision 23). A custom program's id is a UUID and no catalog slug takes it, so it can't name
 * a real program, and every `:program` route but the lift-record writes refuses it.
 */
export const NON_CYCLE_PROGRAM = 'non-cycle';

/** Strength classification tier relative to bodyweight-based standards. */
export type StrengthTier = 'intermediate' | 'advanced' | 'elite';

/** A bodyweight-multiplier standard for a specific lift and tier. */
export interface StrengthStandard {
  liftId: string;
  tier: StrengthTier;
  multiplier: number;
}

/** A per-user strength goal for a specific lift and tier. */
export interface StrengthGoal {
  userId: string;
  liftId: string;
  tier: StrengthTier;
  /** Overrides the system-default multiplier when set. */
  multiplierOverride?: number;
  targetDate?: Date;
  observedDate?: Date;
}
