import { BodyWeightEntry, ComplexComponent, LiftRecord, MaxReductionFlag, Serialized, StrengthGoalEntry, TrainingMax, TrainingMaxHistoryEntry, ComplexInterval, LiftClassification, LiftModificationMaxMode, LiftName, MovementProfile, WeightUnit, WeekNumber, MacrocycleNumber, MacrocycleOrigin, MacrocycleStatus, SetStage, SetStyle, WeekType, LastSetPlan, GroupTiming, WarmUpBasis } from './domain';
import { DefaultProgressionRequest, DefaultProgressionSetting, LiftProgressionType } from './progression';

// ---------------------------------------------------------------------------
// Training Maxes
// ---------------------------------------------------------------------------

/** Serialized training max as returned by the API. */
export type TrainingMaxResponse = Serialized<TrainingMax> & { unit: WeightUnit };

/** A TM reduction that was blocked and requires explicit user review. */
export type MaxReductionFlagResponse = Serialized<MaxReductionFlag>;

/** A lift recalculation left alone (mirrors core's SkippedLift, #1150). */
export interface SkippedLiftResponse {
  /** The lift as its records name it. */
  lift: LiftName;
  /**
   * It has no training max; the program has no spec row for it and nothing else gave it a rule;
   * or, off-program, its progression type needs a rep target and none resolved (#1211).
   */
  reason: 'no-training-max' | 'no-program-spec' | 'no-target-reps';
}

/**
 * A lift with logged sets in the program and no training max (#1246), from
 * `GET /programs/:program/training-maxes/missing`. Weights are in pounds, the stored unit.
 */
export interface MissingTrainingMaxResponse {
  /**
   * The lift as its latest set stores it, often an id (`bench-press`, or a custom lift's UUID): the
   * value to save its max under, so the max matches its sets. Not for display; see `name`.
   */
  lift: LiftName;
  /** The name to show: the catalog's or the custom lift's, else `lift` as stored (#1290). */
  name: string;
  /** Its stable id (#1139), which a dismissal is keyed by. */
  liftId: string;
  /** ISO 8601 date ("YYYY-MM-DD") of its latest set. */
  lastLoggedDate: string;
  setCount: number;
  /** A starting max from its sets in the 8 weeks up to its latest, or null with no usable set. */
  estimate: { weight: number; unit: WeightUnit; from: { date: string; weight: number; reps: number } } | null;
  /** The lifter answered "Don't ask again": prompts leave it out, and settings lists it apart. */
  dismissed: boolean;
}

/** Response from POST /training-maxes/recalculate. */
export interface RecalculateMaxesResponse {
  maxes: TrainingMaxResponse[];
  /** Lifts whose computed new TM would be lower than the current TM — not auto-applied. */
  flagged: MaxReductionFlagResponse[];
  /** Lifts with logged sets that nothing progressed: no training max, or no rule or rep target to progress them by. */
  skipped: SkippedLiftResponse[];
}

/** Request body for POST /programs/:program/macrocycles/initialize. */
export interface InitializeMacrocycleRequest {
  /** The first workout's date (YYYY-MM-DD). Defaults to today. */
  macrocycleDate?: string;
}

/** Request body for POST /programs/:program/macrocycles: starts the next macrocycle. */
export interface StartNewMacrocycleRequest {
  /** The macrocycle to carry training maxes forward from. Defaults to the current one. */
  fromMacrocycleNum?: number;
  /** The first workout's date (YYYY-MM-DD). */
  macrocycleDate?: string;
  /**
   * The macrocycle the caller believes is current. If another one is, nothing is written and the
   * response is a 409 `macrocycle-not-current`.
   */
  expectedMacrocycleNum?: number;
}

/** Where a suggested training max for the next macrocycle comes from (#2316). */
export type NextMacrocycleMaxSource =
  /** Recalculated from the sets logged in a macrocycle the start ends: `ending` or `alsoEnding`. */
  | { kind: 'recalculated'; program: string; macrocycleNum: number }
  /** A max stored in a program, as of `date` (YYYY-MM-DD). */
  | { kind: 'stored'; program: string; date: string };

/** One lift's training max for the next macrocycle (#2316). Weights are in `unit`. */
export interface NextMacrocycleMax {
  /** The lift as the target program stores it: the value to send back in `trainingMaxes`. */
  lift: LiftName;
  /** The lift's display name. */
  name: string;
  /** The target program's own stored max, or null with none. */
  stored: number | null;
  /** The newest max for this lift in any program, counting what the macrocycles it ends recalculate. */
  suggested: { weight: number; source: NextMacrocycleMaxSource } | null;
  unit: WeightUnit;
}

/**
 * Response from GET /macrocycles/next?program=&from=: what the next macrocycle on `program` would
 * start from when `from`'s current macrocycle (if any) ends.
 */
export interface NextMacrocycleResponse {
  /** The program the preview is for. */
  program: string;
  /** `from`'s current macrocycle, which starting the next one ends; null with none. */
  ending: { program: string; macrocycleNum: number } | null;
  /**
   * A macrocycle `program` itself still has current, when it isn't `from` (the lifter switched
   * away from it without ending it). Starting `program` ends it too; null with none.
   */
  alsoEnding: { program: string; macrocycleNum: number } | null;
  /** One entry per lift the program plans or has a max for, in plan order. */
  maxes: NextMacrocycleMax[];
}

/** Request body for POST /macrocycles/next: ends the current macrocycle and starts the next (#2316). */
export interface StartNextMacrocycleRequest {
  /** The program whose current macrocycle, if any, ends: the lifter's active program. */
  fromProgram: string;
  /** The program to start: `fromProgram` or another. It becomes the active program. */
  program: string;
  /** The first workout's date (YYYY-MM-DD). */
  macrocycleDate: string;
  /**
   * Maxes to store on `program`, in place of what its recalculation stores. Each change is one
   * history entry, dated `macrocycleDate`. Two entries for one lift: the last wins.
   */
  trainingMaxes?: UpdateTrainingMaxesRequest['maxes'];
  /**
   * `fromProgram`'s current macrocycle, from the preview's `ending`; omitted when it has none. Any
   * other state is the 409 `macrocycle-not-current`, and nothing is written.
   */
  expectedMacrocycleNum?: number;
  /** The same for `program`'s own current macrocycle, from the preview's `alsoEnding`. */
  expectedTargetMacrocycleNum?: number;
  /**
   * How many weeks the new macrocycle runs (#2675), in place of the program's own length: at
   * least one of the program's blocks, at most 52 weeks, and a whole number of blocks. Omitted
   * runs the program's own length.
   */
  lengthWeeks?: number;
}

/** Response from POST /macrocycles/next. */
export interface StartNextMacrocycleResponse {
  activeProgram: string;
  dashboard: MacrocycleDashboardResponse;
  /** The status `fromProgram`'s macrocycle closed with, as its history lists it; null when it had none to end. */
  endedStatus: MacrocycleStatus | null;
}

/** Request body for POST /macrocycle-plan: asks the planning agent for a macrocycle plan. */
export interface MacrocyclePlanRequest {
  program: string;
  goal: string;
  macrocycleNum: number;
}

/** Request body for POST /programs/:program/macrocycles/:macrocycleNum/workouts/:workoutNum/skip. */
export interface SkipWorkoutRequest {
  /** The note, in the lifter's own words. */
  reason?: string;
  /** Why, from the fixed list (#3339, requirement-320). Absent leaves the skip with no reason. */
  reasonCode?: SkipReason;
}

/** Request body for POST /programs/:program/macrocycles/current/redate (#1032). */
export interface RedateMacrocycleRequest {
  /** The lifter's local date (YYYY-MM-DD). The re-dated workouts start on or after it. */
  today: string;
}

/**
 * Response from POST /programs/:program/macrocycles/current/redate (#1032, ADR-037): what
 * re-dating the current macrocycle by the saved schedule changed.
 */
export interface RedateMacrocycleResponse {
  /** The macrocycle re-dated, or null when the program has no current macrocycle, so nothing was. */
  macrocycleNum: number | null;
  /** Whether a schedule is saved. Without one, the macrocycle's unlogged workouts lose their scheduled dates. */
  scheduled: boolean;
  /** Workouts given a new date. Always 0 without a schedule. */
  redated: number;
  /** The first new date (YYYY-MM-DD), or null when nothing was re-dated. */
  firstDate: string | null;
  /** Logged or skipped workouts that kept their scheduled dates. Any keeps the macrocycle in schedule mode. */
  kept: number;
}

/**
 * How the schedule follows a changed macrocycle length (#2726). `extend` keeps every workout's
 * date and number, adding workouts after the last one or dropping the unlogged ones past the new
 * end; `redistribute` re-dates every unlogged workout from `today` across the new length.
 */
export type MacrocycleLengthScheduleChange = 'extend' | 'redistribute';

/**
 * What happens to workouts logged past a shortened macrocycle's new end (#2726): `keep` leaves
 * them, numbered as they are, outside the schedule; `move` moves their sets onto the last
 * unlogged days of the shorter run.
 */
export type LoggedPastEndChoice = 'keep' | 'move';

/** Request body for POST /programs/:program/macrocycles/:macrocycleNum/length (#2726). */
export interface ChangeMacrocycleLengthRequest {
  /**
   * The new length in weeks: at least one of the program's blocks, at most 52 weeks, and a whole
   * number of blocks, as for a new macrocycle (#2675).
   */
  lengthWeeks: number;
  /** Defaults to `extend`. */
  schedule?: MacrocycleLengthScheduleChange;
  /**
   * Required when the new length leaves logged workouts past its end; without it the change is a
   * 400 `logged-past-end` and nothing is written.
   */
  loggedPastEnd?: LoggedPastEndChoice;
  /**
   * The workouts logged past the new end when the lifter checked the change (the dry run's
   * `loggedPastEnd`). When given and the save finds others, as when a workout was logged since,
   * the change is a 409 `length-plan-changed` and nothing is written, so a move the lifter didn't
   * see can't happen.
   */
  expectedLoggedPastEnd?: number[];
  /** The lifter's local date (YYYY-MM-DD), from which `redistribute` re-dates. */
  today: string;
  /** Plans the change and returns what it would do, writing nothing. */
  dryRun?: boolean;
}

/** Response from POST /programs/:program/macrocycles/:macrocycleNum/length (#2726). */
export interface ChangeMacrocycleLengthResponse {
  macrocycleNum: number;
  /** The length the macrocycle runs, in weeks, after the change. */
  lengthWeeks: number;
  /** Its workouts after the change. */
  workouts: number;
  /** Its last workout's date (YYYY-MM-DD) after the change. */
  lastDate: string | null;
  /** The workouts logged past the new end, which `loggedPastEnd` decides about; empty when none. */
  loggedPastEnd: number[];
  /**
   * The shortest length, in weeks, that still holds every logged workout; null when the requested
   * length already does.
   */
  shortestHoldingWeeks: number | null;
  /** Whether the shorter run has enough unlogged days to move `loggedPastEnd` onto. */
  canMove: boolean;
  /** Each moved workout's old and new number; empty unless `loggedPastEnd` was `move`. */
  moved: Array<{ from: number; to: number }>;
  /** Unlogged workouts the change drops from the end. */
  dropped: number;
  /** Whether the change was written: false for a dry run. */
  applied: boolean;
}

/** Request body for updating one or more training maxes. */
export interface UpdateTrainingMaxesRequest {
  maxes: Array<{
    lift: LiftName;
    weight: number;
    unit: WeightUnit;
  }>;
}

// ---------------------------------------------------------------------------
// Training Max History
// ---------------------------------------------------------------------------

/**
 * A single entry in the training max history timeline. The history reads leave out a
 * modification's own maxes, so `modificationId` never appears, and the set's `reps` isn't sent.
 */
export type TrainingMaxHistoryEntryResponse = Omit<
  Serialized<TrainingMaxHistoryEntry>,
  'reps' | 'modificationId'
> & { unit: WeightUnit };

/** Response from GET /training-maxes/history. */
export interface TrainingMaxHistoryResponse {
  entries: TrainingMaxHistoryEntryResponse[];
}

/** Request body for PATCH /training-maxes/history/:id. */
export interface UpdateTrainingMaxHistoryRequest {
  isPR?: boolean;
  goalMet?: boolean;
}

// ---------------------------------------------------------------------------
// Workouts
// ---------------------------------------------------------------------------

/** A single set within a workout. */
export interface SetResponse {
  /**
   * The logged record's id — the same value as {@link LiftRecordResponse.id},
   * valid for `PATCH /programs/:program/lift-records/:id`. Built from the
   * stored record, so under a `replace` lift override it still addresses the
   * row as persisted (the lift the set is grouped under may be the replacement).
   */
  id: string;
  setNum: number;
  weight: number;
  reps: number;
  amrap: boolean;
  /** Free-text notes on the logged record; `''` when none. */
  notes: string;
  /** The modifications on for this set, present only when there are any. */
  modifications?: LiftModificationRef[];
  /** The barbell complex this set was done in, present only for a complex set (#1494). */
  complex?: string;
  /** Which round of {@link complex}, from 1, when known. */
  complexRound?: number;
  /** The group of the day the set was done in (#1738), as {@link LiftRecord.setGroup}. */
  setGroup?: string;
  /** How the set continued past its first stage (#1738), with {@link stages}. */
  setStyle?: SetStyle;
  /** The set's stages after the first (#1738), present exactly when {@link setStyle} is. */
  stages?: SetStage[];
  /**
   * The component lift, as stored, on a set listed under a complex slot (#1496): that slot's sets
   * are of several lifts. Absent on a lift's own sets.
   */
  lift?: LiftName;
  /**
   * The lift the set is stored under, present only when that is another lift than the one listing
   * it: a set logged under a slot's earlier lift before a Manage Lifts swap (#1014). The set moves
   * that lift's training max, not the listing lift's (#1608).
   */
  storedLift?: LiftName;
  /** Present, and true, when the set never moves a training max (#1578). */
  holdsMax?: true;
  /** Present, and true, when the set was logged after its group's time cap ran out (#2066). */
  overTime?: true;
  /** {@link CreateLiftRecordRequest.plannedWeight}, when the set was logged with one (#1609). */
  plannedWeight?: number;
  /** {@link CreateLiftRecordRequest.loggedBodyWeight}, when the set was logged with one (#1613). */
  loggedBodyWeight?: number;
}

/** A single lift's sets within a workout. */
export interface WorkoutLiftResponse {
  lift: LiftName;
  sets: SetResponse[];
  /** True when derived from the program spec with no logged sets yet; false when backed by real records. */
  planned: boolean;
  /**
   * The lift whose slot this one took, present only when a Manage Lifts
   * `replace` put it here (followed back through a chain of swaps): a spec lift,
   * or a lift added through Manage Lifts, whose slot has no prescription (#1026).
   * A swap changes the movement, not the slot: resolve this lift's prescription
   * by this name, and price it from `lift`'s own training max (issue #1014).
   */
  replaces?: LiftName;
  /**
   * Which occurrence of `replaces` the slot is, present only above 0: where the day plans that
   * lift twice, the slot takes that occurrence's prescription (#1637).
   */
  replacesOccurrence?: number;
  /**
   * How a swap the lifter keeps for a lift their equipment can't do (#2288) applies to this slot:
   * `applied` when it put this lift here, in place of `replaces`; `open` when the slot is the
   * day's own plan, so one saved in the lift's `substitutions` would apply. Absent on a slot the
   * lifter added or swapped in this workout, once the workout has a logged set, and for a lifter
   * with no equipment saved.
   */
  standingSwap?: 'applied' | 'open';
  /**
   * Present, and true, on a lift a Manage Lifts `add` put in this workout (#1578), and on a lift
   * swapped into such a lift's slot: the day's plan has no slot of its own for it. Its sets are
   * logged with `holdsMax`.
   */
  added?: true;
  /**
   * The group the program day plans this lift in (#1739), one letter: the day's lifts with the same
   * letter are done together, in list order, two as a superset and three or more as a circuit. A
   * swapped-in lift keeps its slot's group; an added or logged-only lift has none. Absent for a
   * lift in no group, and for every member of a group the day's overrides left with one.
   *
   * A program-day group (#1743) letters its members too, with the first letters no row group on
   * this workout uses, and names itself in {@link dayGroupId}.
   */
  group?: string;
  /**
   * How the program day times this lift's row group (#2064): a cap or a round every interval. Every
   * member of the group carries the same timing. Absent for an untimed group, a lift in no group, a
   * program-day group's members, and a row group this workout split.
   */
  groupTiming?: GroupTiming;
  /**
   * The program-day group this lift's `group` comes from (#1743): a pairing the lifter made for
   * every workout on this day of the program. Absent for a row's group and for a lift in none. An
   * `ungroup` lift override with this id as its `lift` opts this workout out of it.
   */
  dayGroupId?: string;
  /**
   * The plan the program day's row has for this lift's last working set (#1740): a drop or
   * rest-pause set whose stages follow its first. A swapped-in lift keeps its slot's plan; an added
   * or logged-only lift has none. The stage weights are planned from the set's own weight, with
   * core's `plannedStages`, as the set's weight is planned from the training max.
   */
  lastSet?: LastSetPlan;
  /**
   * For a barbell complex's slot, the slot number its new rounds are stored under, from 0: pass it
   * to core's `complexSetKey` (#1790). It is the slot's place among the day's complexes unless
   * another complex's rows, logged before a slot left the plan, already sit there.
   */
  complexSlot?: number;
  /**
   * Which occurrence of `lift` in this workout, from 0, present only above 0: a
   * program can plan one lift twice in a day, and each occurrence lists its own
   * sets (#1027). Log a set against an occurrence by sending this value back in
   * {@link CreateLiftRecordRequest.occurrence}.
   */
  occurrence?: number;
  /**
   * The lift's latest session before this workout, which a `double` lift plans from (#1211):
   * another workout in this macrocycle dated on or before this one (by its `overrideDate`
   * when rescheduled), under any spelling of the lift, counting only the lift's first
   * occurrence in it. Its date (`YYYY-MM-DD`) and each set's reps, by set number. Absent
   * when the lift has none (#1252).
   */
  lastSession?: { date: string; reps: number[] };
}

/**
 * The request header a page sends its macrocycle's stable id in
 * ({@link WorkoutResponse.macrocycleId}, #1198). The API's CORS config allows it.
 */
export const MACROCYCLE_ID_HEADER = 'X-Macrocycle-Id';

/**
 * The request header a client sends a write's idempotency key in (draft-ietf-httpapi-idempotency-key-header,
 * #1662). A retry with the same key gets the first request's response instead of running again;
 * a write the user means to make twice sends a new key. Lift-override writes honour it; #1697
 * extends it to the other writes.
 */
export const IDEMPOTENCY_KEY_HEADER = 'Idempotency-Key';

/** The response header set to `true` on a response replayed for a repeated idempotency key. */
export const IDEMPOTENT_REPLAYED_HEADER = 'Idempotent-Replayed';

/**
 * Why a workout was skipped, from a fixed list so the reasons can be counted across programs
 * (#3339, requirement-320). Which of them are legitimate is `@lifting-logbook/core`'s
 * `isLegitimateSkipReason` (rule-332). A skip saved before the list has no reason.
 */
export const SKIP_REASONS = [
  'injury',
  'excessive_fatigue',
  'illness',
  'travel',
  'schedule_conflict',
  'other',
] as const;

export type SkipReason = (typeof SKIP_REASONS)[number];

/** Whether a stored or sent value is one of the `SKIP_REASONS`. */
export function isSkipReason(value: unknown): value is SkipReason {
  return typeof value === 'string' && (SKIP_REASONS as readonly string[]).includes(value);
}

/** Serialized workout as returned by the API. */
export interface WorkoutResponse {
  program: string;
  macrocycleNum: MacrocycleNumber;
  /**
   * The macrocycle's stable id, which a renumbering doesn't change. Every write a workout page
   * makes sends it, so a page left open can't write into another macrocycle (#1198). Absent
   * when the program has no macrocycle yet.
   */
  macrocycleId?: string;
  workoutNum: number;
  /** The *program* week — past the stored block, for a tiled program. */
  week: WeekNumber;
  /**
   * The workout's day within its week: the `offset` of the spec rows that plan
   * it. `GET /programs/:program/spec` serves the one untiled block, so resolve
   * those rows through the block week — `specRowsForWorkoutDay` in
   * `@lifting-logbook/core` (issue #1014).
   * - `null`: the program has no day for this workout (a scheduled workout past
   *   the program's last day, #1023). It plans no lifts, and nothing on it has
   *   a prescription.
   * - Absent: only from an API that predates this field.
   */
  offset?: number | null;
  date: string; // ISO 8601 date string
  overrideDate?: string; // ISO 8601 date string; present when the user has rescheduled
  skipped: boolean;
  /** Why the lifter skipped it, in their own words (#2492): the note. Absent when it isn't skipped or no note was given. */
  skipReason?: string;
  /** Why the lifter skipped it, from the fixed list (#3339). Absent when it isn't skipped or for a skip saved before the list. */
  skipReasonCode?: SkipReason;
  /**
   * The lifter ended the workout, with Finish workout or End workout (#2850). A workout with logged
   * sets that isn't ended is partly logged (#2797). Absent only from an API that predates the field.
   */
  ended?: boolean;
  lifts: WorkoutLiftResponse[];
  /**
   * Lifts the workout lists more than once although the program doesn't plan them so, which the
   * lifter hasn't answered Combine or Leave as-is for (#1109). Absent when there are none.
   */
  duplicateLifts?: string[];
  bodyWeightEntry?: Pick<BodyWeightEntry, 'weight' | 'unit'>;
}

/**
 * Request body for PATCH
 * /programs/:program/macrocycles/:macrocycleNum/workouts/:workoutNum/reschedule.
 *
 * Shared contract for the reschedule request shape: the backend `RescheduleDto`
 * (`apps/api`) implements this interface and the api-client builds its request
 * body as this type, so the two cannot drift. The endpoint returns 204 No
 * Content, so there is no corresponding response type — the reschedule result is
 * surfaced on the read side via `WorkoutResponse.overrideDate` and
 * `MacrocycleDashboardResponse.dateOverrides`.
 */
export interface RescheduleRequest {
  /** Target calendar date in `YYYY-MM-DD` format (no time or timezone component). */
  newDate: string;
}

// ---------------------------------------------------------------------------
// Lift Records
// ---------------------------------------------------------------------------

/**
 * Serialized lift record as returned by the API. `occurrence` is present only above 0 (#1027),
 * `modifications` only when there are any, and `holdsMax` and `overTime` only when true (#1578,
 * #2066).
 */
export type LiftRecordResponse = Omit<
  Serialized<LiftRecord>,
  'modifications' | 'modificationAmounts' | 'holdsMax' | 'overTime'
> & {
  id: string;
  /** The modifications on for this set, present only when there are any. */
  modifications?: LiftModificationRef[];
  /** Present, and true, when the set never moves a training max (#1578). */
  holdsMax?: true;
  /** Present, and true, when the set was logged after its group's time cap ran out (#2066). */
  overTime?: true;
};

/** Request body for logging a new lift record. */
export interface CreateLiftRecordRequest {
  program: string;
  macrocycleNum: MacrocycleNumber;
  workoutNum: number;
  /** Bare calendar date ("YYYY-MM-DD", no time/offset — see CreateLiftRecordDto.date in apps/api). When omitted the server uses the scheduled date for this workout, falling back to today. */
  date?: string;
  lift: LiftName;
  /** The workout lift's {@link WorkoutLiftResponse.occurrence}; omit for its first occurrence. */
  occurrence?: number;
  /**
   * The workout lift's {@link WorkoutLiftResponse.replaces}: the planned slot the page showed this
   * lift in, when it showed it swapped in (#2533). The first set of a workout keeps the standing
   * swap the page showed in that slot, though it was taken away since. Omit for a lift in its own slot.
   */
  replaces?: LiftName;
  /** The workout lift's {@link WorkoutLiftResponse.replacesOccurrence}; only with `replaces`. */
  replacesOccurrence?: number;
  setNum: number;
  weight: number;
  reps: number;
  notes?: string;
  /**
   * The ids of the modifications on for this set. Each must belong to this user and to `lift`,
   * with at most one whose `maxMode` is `own`. Omit when there are none.
   */
  modifications?: string[];
  /**
   * The amount each of those modifications carried, by id (#2156). An id must be in
   * `modifications`, belong to a modification that takes an amount, and the amount is 0 or more.
   */
  modificationAmounts?: Record<string, number>;
  /**
   * The name of the barbell complex the set was done in (#1496), as logged sets name it (#1494).
   * Omit for an ordinary set.
   */
  complex?: string;
  /** Which round of {@link complex}, from 1. Only with `complex`. */
  complexRound?: number;
  /**
   * The group of the day the set was done in, by its label (#1738): a superset or circuit. Omit for
   * a set done on its own.
   */
  setGroup?: string;
  /**
   * How the set continued past its first stage (#1738): `weight` and `reps` are the first stage,
   * and {@link stages} the rest. Send both or neither. A complex set has no stages.
   */
  setStyle?: SetStyle;
  /**
   * The stages after the first, in order. A drop stage is lighter than the stage before it and has
   * no rest; a rest-pause stage is at the set's weight and may give its rest.
   */
  stages?: SetStage[];
  /**
   * The set never moves a training max (#1578): an extra set past the plan, or a set of a lift
   * added for the day. It still counts for PRs and volume. Omit, or false, for a planned set.
   */
  holdsMax?: boolean;
  /**
   * The set was logged after its group's time cap ran out (#2066). It is kept, but the density
   * progression doesn't count it. Omit, or false, for a set inside the zone or in no capped group.
   */
  overTime?: boolean;
  /**
   * The weight the plan offered the set at when it was logged, in the terms `weight` is in: the
   * added load for a bodyweight lift (#1609). Finish workout's max reset compares the set with it.
   * Omit for a set with no plan slot.
   */
  plannedWeight?: number;
  /**
   * The body weight, in lbs, subtracted to log `weight` as the added load alone (#1613): the
   * workout logger sends it for a bodyweight lift's program set, whose total load the plan offered.
   * Omit when `weight` is the whole load: every other lift, and a complex, non-cycle or focus set.
   */
  loggedBodyWeight?: number;
}

// ---------------------------------------------------------------------------
// Non-cycle workouts (#1184): training outside any program, stored under the reserved program
// NON_CYCLE_PROGRAM in one macrocycle numbered 1. Later sets go through
// `POST /programs/non-cycle/lift-records` with the workout's number and date, and edits through
// `PATCH /programs/non-cycle/lift-records/:id`, both sending `macrocycleId`.
// ---------------------------------------------------------------------------

/** Request body for `POST /non-cycle-workouts`: the workout's date and its first set. */
export interface CreateNonCycleWorkoutRequest {
  /** The lifter's local calendar day ("YYYY-MM-DD"), no more than one day past the server's. */
  date: string;
  lift: LiftName;
  occurrence?: number;
  setNum: number;
  weight: number;
  reps: number;
  notes?: string;
  modifications?: string[];
  modificationAmounts?: Record<string, number>;
  /** The complex the first set was done in (#1571), as {@link CreateLiftRecordRequest.complex}. */
  complex?: string;
  /** Which round of {@link complex}, from 1. Only with `complex`. */
  complexRound?: number;
  /** As {@link CreateLiftRecordRequest.setGroup} (#1738). */
  setGroup?: string;
  /** As {@link CreateLiftRecordRequest.setStyle} (#1738). */
  setStyle?: SetStyle;
  /** As {@link CreateLiftRecordRequest.stages} (#1738). */
  stages?: SetStage[];
}

/** One non-cycle workout and its sets. */
export interface NonCycleWorkoutResponse {
  workoutNum: number;
  /** ISO 8601 date. */
  date: string;
  /** The non-cycle macrocycle's stable id, sent with every write to the workout (#1198). */
  macrocycleId: string;
  /** In lift then set order. */
  records: LiftRecordResponse[];
}

/**
 * Request body for `POST /programs/:program/macrocycles/:macrocycleNum/workouts/:workoutNum/attach`
 * (#2790): the logged workout whose sets move into that workout of the current macrocycle. It is a
 * non-cycle workout or a workout of another macrocycle, named by that macrocycle's stable id (the
 * non-cycle workouts' own macrocycle has one too) and its workout number. The target macrocycle's
 * id travels in the `X-Macrocycle-Id` header, as with any page write.
 */
export interface AttachWorkoutRequest {
  sourceMacrocycleId: string;
  sourceWorkoutNum: number;
}

/**
 * One workout `GET /programs/:program/macrocycles/:macrocycleNum/attachable-workouts` offers to
 * move into the current macrocycle (#2790): a logged workout of another macrocycle or a non-cycle
 * workout, dated on or after the macrocycle's start. Names the macrocycle it belongs to now, so the
 * lifter knows whose history the move changes.
 */
export interface AttachableWorkoutResponse {
  /** Stable id of the macrocycle the workout belongs to now; the request's `sourceMacrocycleId`. */
  macrocycleId: string;
  /** That macrocycle's program; `non-cycle` for a workout that belongs to no macrocycle. */
  program: string;
  macrocycleNum: number;
  workoutNum: number;
  /** ISO 8601 date of the workout's first set. */
  date: string;
  sets: number;
}

/**
 * What a non-cycle workout shows beside a lift for reference (decision 23): its training max in
 * the active program, and the previous max with the reps last performed at it. Weights are in
 * pounds, the stored unit. `null` when the active program has no max for the lift.
 */
export interface NonCycleReferenceResponse {
  lift: LiftName;
  reference: { trainingMax: number; previous: { weight: number; reps: number } | null } | null;
}

/** Request body for updating an existing lift record (in-session editing). */
export interface UpdateLiftRecordRequest {
  weight?: number;
  reps?: number;
  notes?: string;
  /** Replaces the set's list, under the rules on {@link CreateLiftRecordRequest.modifications}. */
  modifications?: string[];
  /** Replaces the set's amounts as a whole (#2156); an empty object clears them. */
  modificationAmounts?: Record<string, number>;
  /** Sets {@link CreateLiftRecordRequest.holdsMax}: Finish workout holds a lift's sets once its max is decided (#1580). */
  holdsMax?: boolean;
  /** Sets the set's group label (#1738); `null` takes it out of its group. */
  setGroup?: string | null;
  /**
   * Replaces the set's stages (#1738), under the rules on {@link CreateLiftRecordRequest.stages},
   * checked against the set's weight after this update. Send both or neither; `null` for both
   * makes it a set of one stage.
   */
  setStyle?: SetStyle | null;
  stages?: SetStage[] | null;
}

// ---------------------------------------------------------------------------
// Body Weight
// ---------------------------------------------------------------------------

/** A weigh-in to record: the lifter has one per date, and recording a date again replaces it. */
export interface RecordBodyWeightRequest {
  date: string; // Bare calendar date ("YYYY-MM-DD", no time/offset)
  weight: number;
  unit: WeightUnit;
}

/** Body of `PUT /body-weight/:date`; the date is in the path. */
export type PutBodyWeightRequest = Omit<RecordBodyWeightRequest, 'date'>;

/**
 * Returned by `POST /web-sign-in-tokens` (#2997): a one-time token that signs the web app in as
 * the caller, so a page the mobile app opens in the browser needs no second sign-in.
 */
export interface WebSignInTokenResponse {
  token: string;
}

/** Serialized body weight entry as returned by the API. */
export interface BodyWeightResponse {
  date: string; // ISO 8601 date string ("YYYY-MM-DD")
  weight: number;
  unit: WeightUnit;
}

/**
 * A weigh-in found in the notes of a bodyweight lift's sets (#1630), returned by
 * `GET /body-weight/note-candidates`. Nothing is saved until the lifter saves it.
 */
export interface BodyWeightNoteCandidate {
  date: string; // "YYYY-MM-DD"
  /** The number the notes start with, read in `unit`, the lifter's preferred unit. */
  weight: number;
  unit: WeightUnit;
  /** Each set note it was read from, sorted by lift, then note. */
  sources: { lift: string; note: string }[];
  /** Another candidate on the same date has a different weight. */
  conflict: boolean;
  /** The weigh-in already recorded for the date, if there is one. */
  recorded?: BodyWeightResponse;
}

/** `POST /body-weight/batch`: records each weigh-in, replacing any already recorded for its date. */
export interface RecordBodyWeightsRequest {
  entries: BodyWeightResponse[];
}

// ---------------------------------------------------------------------------
// Body measurements (#1865). The kinds, their bounds and their units are the catalog in
// packages/core/src/measurements/catalog.ts; weight is one kind.
// ---------------------------------------------------------------------------

/** The unit lengths are shown in. Stored values keep the unit they were entered in. */
export type LengthUnit = 'in' | 'cm';

/** The only values the `lengthUnit` setting may take. */
export const LENGTH_UNIT_OPTIONS = ['in', 'cm'] as const;

/** `none` for a kind that isn't a limb, or a limb measured once; `left` and `right` otherwise. */
export type BodyMeasurementSide = 'none' | 'left' | 'right';

/** `mm` is for skinfolds only (#2272): entered and shown in mm whatever the length unit. */
export type BodyMeasurementUnit = WeightUnit | LengthUnit | '%' | 'mm';

/**
 * How a body-fat reading was measured (#2069). The first three are calculated by the app, from tape
 * measurements or the seven Jackson-Pollock skinfolds and age (#2275), and never stored;
 * `not_recorded` is for readings saved before methods existed.
 */
export const BODY_FAT_METHODS = [
  'us_navy',
  'relative_fat_mass',
  'jackson_pollock_7',
  'calipers',
  'dexa',
  'air_displacement',
  'underwater_weighing',
  'bioimpedance',
  'body_scan_3d',
  'visual_estimate',
  'not_recorded',
] as const;

export type BodyFatMethod = (typeof BODY_FAT_METHODS)[number];

/** Which sex-specific coefficients the calculated methods use. Not a sex or gender field. */
export const BODY_FAT_FORMULAS = ['male', 'female'] as const;

export type BodyFatFormula = (typeof BODY_FAT_FORMULAS)[number];

/**
 * The length unit a lifter's settings read as: the one they chose, else `cm` for a kg lifter and
 * `in` otherwise, `lbs` being the app's default weight unit.
 */
export function resolveLengthUnit(stored: LengthUnit | null | undefined, weightUnit: WeightUnit | null | undefined): LengthUnit {
  return stored ?? (weightUnit === 'kg' ? 'cm' : 'in');
}

/** Where a mid-thigh reading is taken, in cm above the top of the kneecap (#2272): limits and defaults. */
export const MID_THIGH_DISTANCE_LIMITS = { MIN_CM: 5, MAX_CM: 30 } as const;

/** 15 cm, or 6 in (15.24 cm) for a lifter who measures in inches, so the default reads as a round number. */
export const DEFAULT_MID_THIGH_DISTANCE_CM: Readonly<Record<LengthUnit, number>> = { cm: 15, in: 15.24 };

/** The mid-thigh distance a lifter's settings read as: the one they set, else the default for their length unit. */
export function resolveMidThighDistanceCm(stored: number | null | undefined, lengthUnit: LengthUnit): number {
  return stored ?? DEFAULT_MID_THIGH_DISTANCE_CM[lengthUnit];
}

/** How many days ahead the Focus page suggests a training phase's focus block (#2478): limits and default. */
export const PHASE_SUGGESTION_DAYS_LIMITS = { MIN: 0, MAX: 60 } as const;

/** The look-ahead when the lifter hasn't set one. */
export const DEFAULT_PHASE_SUGGESTION_DAYS = 14;

/** The look-ahead a lifter's settings read as: the one they set, else the default. */
export function resolvePhaseSuggestionDays(stored: number | null | undefined): number {
  return stored ?? DEFAULT_PHASE_SUGGESTION_DAYS;
}

/** One skip reason's count across all the lifter's history, in `GET /compliance` (rule-333). */
export interface ComplianceReasonResponse {
  /** Null for skips saved before the list, with no reason. */
  reason: SkipReason | null;
  /** Skips with this reason. */
  count: number;
  /** Different macrocycles, of any program, those skips fall in. */
  macrocycles: number;
  /** A legitimate reason in two or more macrocycles; `RECURRENCE_CAUSES` in core says what it points at. */
  recurring: boolean;
}

/**
 * GET /compliance (#3339): the rolling quarter ending on the lifter's today (rule-331), the goal,
 * and each skip reason's count over all history.
 */
export interface ComplianceResponse {
  /** The first day of the window (YYYY-MM-DD). */
  windowStart: string;
  /** The last day of the window: the lifter's today. */
  windowEnd: string;
  due: number;
  done: number;
  missed: number;
  /** Missed workouts skipped for a legitimate reason, counted apart (rule-332). */
  legitimateMisses: number;
  /** `done / due` as a whole percent; null with nothing due, when no figure is shown. */
  percent: number | null;
  /** The lifter's compliance goal, a whole percent. */
  goal: number;
  /** In `SKIP_REASONS` order, no-reason skips last; reasons with no skips are left out. */
  reasons: ComplianceReasonResponse[];
  /**
   * The missed workouts in the window, newest first (#3492, requirement-353). Absent from an API
   * that predates it, which a phone build may still be talking to.
   */
  missedWorkouts?: ComplianceMissedWorkoutResponse[] | undefined;
}

/** One missed workout in the compliance window (#3492). */
export interface ComplianceMissedWorkoutResponse {
  /** The day it was due (YYYY-MM-DD). */
  date: string;
  /** The program's id: a built-in slug or a custom program's UUID. */
  program: string;
  macrocycleNum: number;
  workoutNum: number;
  /** Its skip reason; null when it wasn't skipped, or was skipped with none. */
  skipReason: SkipReason | null;
  skipped: boolean;
  /** In the active program's current macrocycle: the only workouts the workout pages open. */
  current: boolean;
}

/** The compliance goal, a whole percent (#3339, requirement-321): limits and default. */
export const COMPLIANCE_GOAL_LIMITS = { MIN: 1, MAX: 100 } as const;

/** The goal when the lifter hasn't set one. */
export const DEFAULT_COMPLIANCE_GOAL = 90;

/** The goal a lifter's settings read as: the one they set, else the default. */
export function resolveComplianceGoal(stored: number | null | undefined): number {
  return stored ?? DEFAULT_COMPLIANCE_GOAL;
}

/** One recorded value, as `GET /measurements` returns it. */
export interface BodyMeasurementResponse {
  date: string; // "YYYY-MM-DD"
  kind: string;
  side: BodyMeasurementSide;
  value: number;
  unit: BodyMeasurementUnit;
  /** Body fat only (#2071): how it was measured. Absent for every other kind. */
  method?: BodyFatMethod;
}

/**
 * One value in `PUT /measurements/:date`. `side` defaults to `none`. `method` is for body fat only
 * and defaults to `not_recorded`; a calculated method can't be recorded (#2071).
 */
export interface BodyMeasurementValue {
  kind: string;
  side?: BodyMeasurementSide;
  value: number;
  unit: BodyMeasurementUnit;
  method?: BodyFatMethod;
}

/**
 * `PUT /measurements/:date`: records or replaces each value sent; the date's other values are left
 * as they are. Recording a limb's side replaces its `none` value, and `none` replaces its sides.
 * A body-fat value replaces only the one of its own method.
 */
export interface RecordBodyMeasurementsRequest {
  values: BodyMeasurementValue[];
}

/** One body-fat reading: recorded, or calculated on read from tape measurements (#2071). */
export interface BodyFatReadingResponse {
  date: string; // "YYYY-MM-DD"
  method: BodyFatMethod;
  percent: number;
  calculated: boolean;
}

/**
 * `GET /measurements/body-fat`: one method's body-fat history (#2071). Methods are never mixed.
 * Calculated methods appear only once the body-fat formula is set and a complete set of their tape
 * measurements exists.
 */
export interface BodyFatHistoryResponse {
  formula: BodyFatFormula | null;
  /** Every method with a reading, the newest reading's first. */
  methods: BodyFatMethod[];
  /** The method `readings` are of: the one asked for, else the newest reading's; null with none. */
  method: BodyFatMethod | null;
  /** That method's readings, in date order. */
  readings: BodyFatReadingResponse[];
}

// ---------------------------------------------------------------------------
// Strength Goals
// ---------------------------------------------------------------------------

/** Serialized strength goal as returned by the API. */
export type StrengthGoalResponse = Serialized<StrengthGoalEntry>;

/** Request body for PUT /programs/:program/strength-goals/:lift. */
export interface UpsertStrengthGoalRequest {
  goalType: 'absolute' | 'relative';
  target?: number;
  unit: 'lbs' | 'kg';
  ratio?: number;
}

// ---------------------------------------------------------------------------
// Macrocycle Dashboard
// ---------------------------------------------------------------------------

/** Per-workout entry within a macrocycle week summary. */
export interface WorkoutSummary {
  workoutNum: number;
  /**
   * ISO 8601 date: the override if the workout was rescheduled, else the date its
   * schedule gave it, else, for a day the schedule gave no date, its spec-relative
   * date.
   */
  date: string;
  skipped: boolean;
}

/** Per-week summary within a macrocycle dashboard. */
export interface MacrocycleWeekSummary {
  /**
   * The *program* week, the week the Macrocycle Dashboard grid and the workout
   * endpoint show these workouts in. It is not the calendar week they fall in,
   * since a schedule sets its own pace (issue #1023, ADR-037).
   */
  week: WeekNumber;
  workouts: WorkoutSummary[];
  completed: boolean;
}

/** One macrocycle, past or current, from `GET /programs/:program/macrocycles` (ADR-042). */
export interface MacrocycleSummaryResponse {
  /** Stable across renumbering; the number isn't. */
  id: string;
  macrocycleNum: MacrocycleNumber;
  /** `YYYY-MM-DD`. */
  startDate: string;
  /** `YYYY-MM-DD`, or null while current or when nothing dates the end. */
  endDate: string | null;
  /**
   * As it reads today: an `in-progress` macrocycle whose last session is more than 14 days old
   * reads as `abandoned`, unless it's current or the lifter chose the status.
   */
  status: MacrocycleStatus;
  origin: MacrocycleOrigin;
  /** The dashboard points at it. */
  current: boolean;
  unmatched: boolean;
  /** The length in weeks chosen for it (#2675). Absent runs the program's own length. */
  lengthWeeks?: number;
}

/** Serialized macrocycle dashboard as returned by the API. */
export interface MacrocycleDashboardResponse {
  program: string;
  macrocycleNum: MacrocycleNumber;
  macrocycleStartDate: string; // ISO 8601 date string
  /**
   * With a schedule, every workout of the program, grouped by program week. With
   * none, empty. A scheduled row past the program's last day is not a workout of
   * the program, so it is left out (issue #1023).
   */
  weeks: MacrocycleWeekSummary[];
  /**
   * The length in weeks chosen for this macrocycle (#2675). Absent runs the program's own length.
   * A client tiling the program's spec itself applies it (`withMacrocycleLength`).
   */
  lengthWeeks?: number;
  currentWeekType: WeekType;
  /**
   * Per-workout metadata for the *whole* macrocycle, in both schedule and no-schedule
   * modes — `weeks` is empty in no-schedule mode, so the Macrocycle Dashboard reads
   * these to render every tiled workout's status without a per-workout fetch
   * (issue #740). Keys are global `workoutNum`s.
   *
   * These are the canonical per-workout source of truth. The per-week
   * `weeks[].workouts[].date` / `.skipped` fields are a schedule-mode display
   * projection derived from the same override/skip data — prefer these top-level
   * maps in new consumers.
   */
  /** `workoutNum` → override date (ISO 8601). Absent key = no override. */
  dateOverrides: Record<number, string>;
  /**
   * `workoutNum` → the first day its sets were logged on (ISO 8601), which can differ from its
   * planned day (#2464). Absent key = nothing logged. `weeks[].workouts[].date` stays the planned day.
   */
  loggedDates: Record<number, string>;
  /** `workoutNum`s explicitly skipped in this macrocycle. */
  skippedWorkoutNums: number[];
  /** `workoutNum`s with at least one logged lift record in this macrocycle. */
  completedWorkoutNums: number[];
  /**
   * `workoutNum`s finished with Finish workout or End workout (#2850), ascending. A workout in
   * `completedWorkoutNums` and not here was started and left unfinished (#3395). Optional: a
   * macrocycle just started has none, and the start's response leaves it out.
   */
  endedWorkoutNums?: number[];
  /**
   * Each workout's lift overrides, keyed by `workoutNum`, in the order each was last written, as
   * `applyLiftOverrides` needs them (#1019). Workouts with none are absent. The dashboard applies
   * them to its cards and its weekly set counts.
   */
  liftOverrides: Record<number, LiftOverrideResponse[]>;
  /** The macrocycle's logged sets, counted per workout and stored lift occurrence (#1019). */
  loggedSetCounts: LoggedSetCountResponse[];
}

/** How many sets are logged under one stored lift occurrence of one workout (#1019). */
export interface LoggedSetCountResponse {
  workoutNum: number;
  /** The lift as stored, before any swap regroups its sets. */
  lift: string;
  /** Which occurrence of `lift` in the workout, from 0 (#1027). */
  occurrence: number;
  /** True for sets logged in a barbell complex (#1496): removing the lift leaves them. */
  inComplex: boolean;
  sets: number;
}

// ---------------------------------------------------------------------------
// Macrocycle Planning Agent
// ---------------------------------------------------------------------------

/** A single proposed training-max change within a macrocycle plan. */
export interface ProposedTrainingMaxChangeResponse {
  lift: LiftName;
  currentWeight: number;
  proposedWeight: number;
  reasoning: string;
}

/** Result of a macrocycle planning agent run. */
export interface MacrocyclePlanResponse {
  proposedChanges: ProposedTrainingMaxChangeResponse[];
  overallReasoning: string;
  partial: boolean;
  partialReason?: string;
}

// ---------------------------------------------------------------------------
// Lifting Program Spec
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Lift Overrides (Manage Lifts)
// ---------------------------------------------------------------------------

/**
 * `ungroup` opts one workout out of a program-day group (#1743): its `lift` is the group's id
 * ({@link WorkoutLiftResponse.dayGroupId}), and deleting the override groups the workout again.
 * It opts a workout out of a row group (#1739) the same way, with {@link rowGroupOptOut} of the
 * group's letter as its `lift` (#1846).
 */
export type LiftOverrideAction = 'add' | 'remove' | 'replace' | 'combine' | 'keep' | 'ungroup';

/**
 * The `lift` of an `ungroup` override that splits the row group lettered `letter` on one workout
 * (#1846). Not the bare letter, which a lift could be named.
 */
export const rowGroupOptOut = (letter: string): string => `row-group:${letter}`;

/** Request body for POST /programs/:program/macrocycles/:macrocycleNum/workouts/:workoutNum/lift-overrides. */
export interface CreateLiftOverrideRequest {
  action: LiftOverrideAction;
  /** The lift, or for `ungroup` the program-day group's id or {@link rowGroupOptOut} of a row group's letter. */
  lift: string;
  /** Required when action is 'replace'. */
  replacedBy?: string;
  /**
   * For a `replace` or `remove`: which occurrence of `lift` it acts on, the workout lift's
   * {@link WorkoutLiftResponse.occurrence}; omit for its first occurrence (#1637). The other
   * occurrences of a lift the workout lists twice are left alone. Ignored for the other actions:
   * the API numbers an add itself, and a Combine or Keep answer is for the lift.
   */
  occurrence?: number;
}

/** A single lift override as returned by the API. */
export interface LiftOverrideResponse {
  action: LiftOverrideAction;
  lift: string;
  replacedBy?: string;
  /** Which occurrence of `lift` it stands for, present only above 0 (#1637). */
  occurrence?: number;
  /** For a `replace`: which occurrence of `replacedBy` the slot became, when stored (#1637). */
  replacedByOccurrence?: number;
}

// ---------------------------------------------------------------------------
// Lift Metadata
// ---------------------------------------------------------------------------

/** Per-user lift metadata as returned by GET /lifts/:lift/metadata. */
export interface LiftMetadataResponse {
  lift: string;
  muscleGroups: string[];
  /**
   * Muscles a working set counts ½ toward (#1017, ADR-036). Both muscle lists empty means the
   * lift uses its built-in defaults.
   */
  secondaryMuscleGroups: string[];
  substitutions: string[];
  foundational: boolean;
  /**
   * The lift's own progression (#1210). Null means the lifter's default, then the catalog's,
   * applies (docs/adr/ADR-043-lift-progression-resolution-and-storage.md).
   */
  progression: LiftProgressionType | null;
  /** The lift's own increment off-program. Null falls back to the default's, then `defaultWeightIncrement`. */
  progressionIncrement: number | null;
  repsLow: number | null;
  repsHigh: number | null;
  /**
   * The lifter's own how-to video link (#2293): an https URL on any host, which wins over the
   * catalog's video. Null means none, so the catalog's video or the search link shows.
   */
  demoUrl: string | null;
}

/**
 * Request body for PATCH /lifts/:lift/metadata. An omitted field is left unchanged; `null`
 * clears a progression field.
 */
export interface PatchLiftMetadataRequest {
  muscleGroups?: string[];
  secondaryMuscleGroups?: string[];
  substitutions?: string[];
  /**
   * The `substitutions` the page showed, which `substitutions` replaces (#2536). Only with
   * `substitutions`: the save is refused with a 409 `lift-substitutions-changed`, and nothing is
   * written, when the lift's stored list, or the row it is read from, differs. Omit to save over
   * whatever is stored.
   */
  expectedSubstitutions?: string[];
  foundational?: boolean;
  progression?: LiftProgressionType | null;
  progressionIncrement?: number | null;
  repsLow?: number | null;
  repsHigh?: number | null;
  /** An https URL of at most 500 characters, trimmed; `null` clears it. */
  demoUrl?: string | null;
}

// ---------------------------------------------------------------------------
// Lifting Program Spec
// ---------------------------------------------------------------------------

/** Per-lift specification within a lifting program (e.g., 5/3/1). */
export interface LiftingProgramSpecResponse {
  week: number;
  lift: LiftName;
  order: number;
  offset: number;
  increment: number;
  sets: number;
  reps: number;
  amrap: boolean;
  warmUpPct: string;
  wtDecrementPct: number;
  activation: string;
  /** The row's progression override (#1210). Absent means the lift's own value applies. */
  progression?: LiftProgressionType;
  /** The bottom of the row's rep range; `reps` is the top. */
  repsLow?: number;
  /**
   * The share of the lift's max the row plans from, as a fraction (#1526). Absent means 100%.
   * It scales the whole plan: warm-ups and work sets are the row's percentages of it.
   */
  loadPct?: number;
  /** True for a row whose logged sets don't move the lift's max (#1527). Absent moves it. */
  holdsMax?: boolean;
  /**
   * The row's group on its day, one letter from `A` to `Z` (#1739): rows of one day with the same
   * letter are done together, in row order. Absent for a row in no group.
   */
  group?: string;
  /** How the row's group is timed (#2064), the same on every row of the group. Absent for none. */
  groupTiming?: GroupTiming;
  /** The row's plan for its last working set (#1740). Absent for a row with none. */
  lastSet?: LastSetPlan;
  /**
   * A test or deload week's row, whose sets `updateMaxes` reads its own way (#1580). Absent for a
   * training week.
   */
  weekType?: Exclude<WeekType, 'training'>;
  /** Ids of the modifications this slot starts with on (#1155). Absent means none. */
  modifications?: string[];
  /**
   * True for a row whose working sets climb (#1819): the same weights, done lightest first, so the
   * top set is the last. Absent descends from set 1.
   */
  ascending?: boolean;
  /**
   * Each working set's rep target, in the order done (#1819), one per set; it replaces `reps` set
   * by set. Absent is `reps` on every set.
   */
  setReps?: number[];
  /**
   * What the row's warm-up percentages are of (#2697), the same on every row of a program. Absent
   * is the top set.
   */
  warmUpBasis?: WarmUpBasis;
  /**
   * The custom program's macrocycle length in weeks (#1552), the same on every row of its spec.
   * Absent for a built-in program and a custom program with none set.
   */
  lengthWeeks?: number;
}

// ---------------------------------------------------------------------------
// User Settings
// ---------------------------------------------------------------------------

/**
 * Day-of-week convention used throughout the schedule subsystem.
 * 0 = Monday … 6 = Sunday.
 *
 * IMPORTANT: do NOT use JavaScript's `Date.getDay()` directly — it returns
 * 0=Sunday. Convert via `(d.getDay() + 6) % 7` to land in this convention.
 */
export const DAY_INDEX = {
  MON: 0,
  TUE: 1,
  WED: 2,
  THU: 3,
  FRI: 4,
  SAT: 5,
  SUN: 6,
} as const;

/** Upper bounds enforced at both the write (DTO) and read (parseSchedule) boundaries. */
export const SCHEDULE_LIMITS = {
  MAX_DAYS_PER_WEEK: 7,
  MAX_ROTATING_WEEKS: 8,
} as const;

export interface UserWorkoutSchedule {
  type: 'fixed' | 'rotating';
  /** For fixed schedules: array of day indices using `DAY_INDEX` (0=Mon … 6=Sun). */
  days?: number[];
  /** For rotating schedules: array of week patterns, each containing day indices. */
  weeks?: number[][];
}

/**
 * Single source of truth for `UserWorkoutSchedule` shape validation.
 * Used by the API DTO write-side check and the repository read-side guard
 * so the two boundaries cannot drift (e.g., upper bounds tightened in only
 * one place). Returns the value narrowed to `UserWorkoutSchedule` when valid.
 */
export function isValidSchedule(value: unknown): value is UserWorkoutSchedule {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const v = value as { type?: unknown; days?: unknown; weeks?: unknown };
  const isDayIdx = (d: unknown): d is number =>
    Number.isInteger(d) && (d as number) >= 0 && (d as number) <= 6;

  if (v.type === 'fixed') {
    if (v.weeks !== undefined) return false;
    if (!Array.isArray(v.days)) return false;
    if (v.days.length < 1 || v.days.length > SCHEDULE_LIMITS.MAX_DAYS_PER_WEEK) return false;
    const seen = new Set<number>();
    for (const d of v.days) {
      if (!isDayIdx(d) || seen.has(d)) return false;
      seen.add(d);
    }
    return true;
  }

  if (v.type === 'rotating') {
    if (v.days !== undefined) return false;
    if (!Array.isArray(v.weeks)) return false;
    if (v.weeks.length < 1 || v.weeks.length > SCHEDULE_LIMITS.MAX_ROTATING_WEEKS) return false;
    for (const week of v.weeks) {
      if (!Array.isArray(week)) return false;
      if (week.length < 1 || week.length > SCHEDULE_LIMITS.MAX_DAYS_PER_WEEK) return false;
      const seen = new Set<number>();
      for (const d of week) {
        if (!isDayIdx(d) || seen.has(d)) return false;
        seen.add(d);
      }
    }
    return true;
  }

  return false;
}

export interface UserSettingsResponse {
  activeProgram: string | null;
  workoutSchedule: UserWorkoutSchedule | null;
  /** Null when unset — callers fall back to 1.25 (see docs/standards/training-max-precision.md). */
  defaultWeightIncrement: number | null;
  /** Null when unset — callers fall back to 'lbs' (see DEFAULT_WEIGHT_UNIT). Display preference only; stored weights are unaffected. */
  unit: WeightUnit | null;
  /**
   * The unit body measurements are shown in (#1865): the lifter's choice, else what
   * `resolveLengthUnit` derives from `unit`. Never null. Stored measurements are unaffected.
   */
  lengthUnit: LengthUnit;
  /** Null when unset: each lift's catalog default applies (#1210). */
  defaultProgression: DefaultProgressionSetting | null;
  /** Which formula the calculated body-fat methods use (#2071); null leaves them unavailable. */
  bodyFatFormula: BodyFatFormula | null;
  /**
   * How far above the top of the kneecap mid-thigh is measured, in cm (#2272): the lifter's choice,
   * else what `resolveMidThighDistanceCm` gives for the length unit. Never null.
   */
  midThighDistanceCm: number;
  /**
   * How many days before a training phase starts the Focus page suggests its focus block (#2478):
   * the lifter's choice, else `DEFAULT_PHASE_SUGGESTION_DAYS`. Never null.
   */
  phaseSuggestionDays: number;
  /**
   * The share of due workouts the lifter aims to do, a whole percent (#3339): the lifter's choice,
   * else `DEFAULT_COMPLIANCE_GOAL`. Never null.
   */
  complianceGoal: number;
}

export interface UpdateUserSettingsRequest {
  workoutSchedule?: UserWorkoutSchedule | null;
  defaultWeightIncrement?: number | null;
  unit?: WeightUnit | null;
  /** `null` clears the choice, so the length unit follows the weight unit again. */
  lengthUnit?: LengthUnit | null;
  /** Replaces the whole default; `null` clears it so the catalog applies again. */
  defaultProgression?: DefaultProgressionRequest | null;
  /** `null` clears it, which leaves the calculated body-fat methods unavailable (#2071). */
  bodyFatFormula?: BodyFatFormula | null;
  /** In cm, within `MID_THIGH_DISTANCE_LIMITS`; `null` clears it so the default applies again. */
  midThighDistanceCm?: number | null;
  /** Whole days, within `PHASE_SUGGESTION_DAYS_LIMITS`; `null` clears it so the default applies again. */
  phaseSuggestionDays?: number | null;
  /** A whole percent, within `COMPLIANCE_GOAL_LIMITS`; `null` clears it so the default applies again. */
  complianceGoal?: number | null;
}

/**
 * The rest timer's settings as the server stores them (#962): the blob core's
 * `normalizeTimerSettings` returns, typed loosely here because its type lives in core. Null when
 * the lifter has never saved any. GET and PUT /users/me/settings/timer both return it.
 */
export interface TimerSettingsResponse {
  settings: Record<string, unknown> | null;
}

/** PUT /users/me/settings/timer: the server normalizes `settings` before storing it. */
export interface PutTimerSettingsRequest {
  settings: Record<string, unknown>;
}

/** The largest normalized timer-settings blob the server stores, in bytes of JSON. */
export const MAX_TIMER_SETTINGS_BYTES = 32_768;

/** The only values `defaultWeightIncrement` may take, matching plate sizes users actually have. */
export const WEIGHT_INCREMENT_OPTIONS = [0.625, 1.25, 2.5, 5] as const;

export const DEFAULT_WEIGHT_INCREMENT = 1.25;

/** The only values the global `unit` preference may take. */
export const WEIGHT_UNIT_OPTIONS = ['lbs', 'kg'] as const;

export const DEFAULT_WEIGHT_UNIT: WeightUnit = 'lbs';

// ---------------------------------------------------------------------------
// Custom Programs
// ---------------------------------------------------------------------------

/**
 * The bounds of a program row's load percentage (#1526), as fractions: 1% to the whole max. The
 * API, the program-spec import and the editor all check against these.
 */
export const LOAD_PCT_MIN = 0.01;
export const LOAD_PCT_MAX = 1;

/** A custom program's row as a create or update request sends it. */
export interface CustomProgramSpecRow {
  week: number;
  offset: number;
  lift: string;
  increment: number;
  order: number;
  sets: number;
  reps: number;
  amrap: boolean;
  warmUpPct: string;
  wtDecrementPct: number;
  activation: string;
  /**
   * The week's type; the create and update DTOs refuse any other value (#1187). Unset is a
   * training week. A response row may hold another value: see {@link CustomProgramSpecResponseRow}.
   */
  weekType?: WeekType;
  /**
   * The row's progression override (#1210). Unset means the lift's own value applies. A
   * response leaves it out when unset. In a request, null sets it unset; an update that leaves
   * it out keeps the stored value, for a client that predates the field.
   */
  progression?: LiftProgressionType | null;
  /**
   * The bottom of the row's rep range; `reps` is the top. Set and left out like `progression`,
   * except that a kept value above the row's `reps` is cleared.
   */
  repsLow?: number | null;
  /**
   * The share of the lift's max the row plans from, as a fraction from `LOAD_PCT_MIN` to `LOAD_PCT_MAX` (#1526).
   * A response leaves it out when unset. In a request, null sets it unset; an update that leaves it
   * out keeps the stored value, as `progression` does.
   */
  loadPct?: number | null;
  /**
   * True for a row whose logged sets don't move the lift's max (#1527). A response leaves it out
   * unless true. In a request, null or false moves the max; an update that leaves it out keeps the
   * stored value, as `loadPct` does.
   */
  holdsMax?: boolean | null;
  /**
   * The row's group on its day, one letter from `A` to `Z` (#1739). Rows of one day (the same
   * `week` and `offset`) with the same letter are done together, in row order: two make a
   * superset, three or more a circuit, and one alone is refused. A response leaves it out when
   * unset. In a request, null sets it unset; an update that leaves it out keeps the stored value,
   * as `holdsMax` does.
   */
  group?: string | null;
  /**
   * How the row's group is timed (#2064): a cap of 1 to 60 minutes, or a round every 1 to 600
   * seconds for 1 to 25 rounds. Every row of a group gives the same timing, and a row in no group
   * gives none. A response leaves it out when unset. In a request, null sets it unset; an update
   * that leaves it out keeps the stored value while the row stays in a group.
   */
  groupTiming?: GroupTiming | null;
  /**
   * The row's plan for its last working set (#1740): a drop or rest-pause set. A response leaves
   * it out when unset. In a request, null sets it unset; an update that leaves it out keeps the
   * stored value, as `group` does.
   */
  lastSet?: LastSetPlan | null;
  /**
   * Ids of the modifications this slot starts with on (#1155). Left out keeps the stored row's
   * list, so a client that predates the field can't clear it; `[]` clears it.
   */
  modifications?: string[];
  /**
   * True for a row whose working sets climb (#1819), done lightest first so the top set is the
   * last. A response leaves it out unless true. In a request, null or false descends; an update
   * that leaves it out keeps the stored value, as `holdsMax` does.
   */
  ascending?: boolean | null;
  /**
   * Each working set's rep target, in the order done (#1819): one whole number of at least 1 per
   * set, replacing `reps` set by set. A response leaves it out when unset. In a request, null sets
   * it unset; an update that leaves it out keeps the stored value, as `group` does.
   */
  setReps?: number[] | null;
  /**
   * What the row's warm-up percentages are of (#2697), the same on every row of a program. A
   * response leaves it out for the top set. In a request, null is the top set; an update that
   * leaves it out keeps the stored value.
   */
  warmUpBasis?: WarmUpBasis | null;
}

/**
 * A custom program's row as the API returns it. Its `weekType` is a `string`, not a `WeekType`: a
 * row stored before #1187 checked the value reads back with whatever it was saved with (#1685). A
 * client sending the row back maps that value to a `WeekType` or leaves it out.
 */
export interface CustomProgramSpecResponseRow extends Omit<CustomProgramSpecRow, 'weekType'> {
  weekType?: string;
}

export interface CustomProgramResponse {
  id: string;
  name: string;
  description: string | null;
  baseTemplate: string | null;
  /** How many weeks a macrocycle of the program runs (#1552). Null runs one spec block. */
  lengthWeeks: number | null;
  createdAt: string;
  specs: CustomProgramSpecResponseRow[];
}

export interface CustomProgramSummaryResponse {
  id: string;
  name: string;
  description: string | null;
  baseTemplate: string | null;
  createdAt: string;
}

export interface CreateCustomProgramRequest {
  name: string;
  description?: string;
  baseTemplate?: string;
  /** How many weeks a macrocycle runs (#1552), within the `CUSTOM_PROGRAM_LENGTH_*` bounds. */
  lengthWeeks?: number | null;
  specs: CustomProgramSpecRow[];
}

export interface UpdateCustomProgramRequest {
  name?: string;
  description?: string;
  /** Left out keeps the stored length; null clears it (#1552). */
  lengthWeeks?: number | null;
  specs?: CustomProgramSpecRow[];
}

/**
 * The bounds of a custom program's macrocycle length in weeks (#1552). A year is the most a
 * macrocycle of a training program plausibly runs.
 */
export const CUSTOM_PROGRAM_LENGTH_MIN = 1;
export const CUSTOM_PROGRAM_LENGTH_MAX = 52;

export interface SwitchProgramResponse {
  activeProgram: string;
  macrocycleNum: number;
}

// ---------------------------------------------------------------------------
// Lift Record CSV Import
// ---------------------------------------------------------------------------

/**
 * Machine-readable reason for an {@link ImportError}, stable across validator wording
 * changes. `ImportError.field` is a free-form string with no compile-time guarantee
 * the producing validator still emits that exact value — #911's `IMPORT_ERROR_FIELD_LIFT`
 * constant hardens the *value* against typos, but nothing stops a validator from
 * omitting `field` altogether on a new error site, silently breaking any branch keyed
 * off it. `code` is required on every `ImportError`, closing that gap: a UI branch
 * that needs to react to a specific failure (e.g. gating an affordance) should key off
 * `code`, not `field`. See #913. Kebab-case, like the response-level `ApiErrorCode` (#1659).
 */
export type ImportErrorCode =
  | 'macrocycle-num-invalid'
  | 'workout-num-invalid'
  | 'set-num-invalid'
  | 'weight-invalid'
  | 'reps-invalid'
  | 'date-invalid'
  | 'unrecognized-lift'
  | 'lift-empty'
  | 'goal-type-invalid'
  | 'target-invalid'
  | 'ratio-invalid'
  | 'unit-invalid'
  | 'week-invalid'
  | 'offset-invalid'
  | 'increment-invalid'
  | 'order-invalid'
  | 'sets-invalid'
  | 'wt-decrement-pct-invalid'
  | 'week-type-invalid'
  | 'load-pct-invalid'
  | 'holds-max-invalid'
  /** A program row's `Group` that isn't one letter, `A` to `Z` (#1739). */
  | 'group-invalid'
  /** A program row alone in its group on its day: a group needs two or more rows (#1739). */
  | 'group-too-small'
  /** A program row's `Group Timing` that isn't a cap or interval in bounds (#2064). */
  | 'group-timing-invalid'
  /** A program row with a `Group Timing` and no `Group` (#2064). */
  | 'group-timing-no-group'
  /** A program row whose `Group Timing` differs from its group's other rows' (#2064). */
  | 'group-timing-mismatch'
  /** A program row's last-set plan (`Last Set` to `Stage Rule`) that is missing a field or contradicts itself (#1740). */
  | 'last-set-invalid'
  /** A program row's `Ascending?` that isn't TRUE, FALSE or blank (#1819). */
  | 'ascending-invalid'
  /** A program row's `Set Reps` that isn't one whole number of at least 1 per set (#1819). */
  | 'set-reps-invalid'
  /** A program row's `Warm-Up %` that isn't a ramp name or a list of sets (#2697). */
  | 'warm-up-invalid'
  /** A program row's `Warm-Up Of` that isn't `top set`, `training max` or blank (#2697). */
  | 'warm-up-of-invalid'
  /** A program row whose `Warm-Up Of` differs from the program's other rows' (#2697). */
  | 'warm-up-of-mismatch'
  | 'logged-body-weight-invalid'
  | 'file-parse-failed'
  | 'row-limit-exceeded'
  | 'occurrence-invalid'
  | 'status-invalid'
  /** A row's `Modifications` cell naming more ids than a set or program slot can have (#1931). */
  | 'modifications-invalid'
  | 'complex-round-invalid'
  | 'set-group-invalid'
  | 'set-style-invalid'
  | 'stages-invalid'
  | 'complex-name-invalid'
  | 'component-invalid'
  | 'complex-interval-invalid'
  /** A `groups.csv` group with a blank or overlong name (#1742). */
  | 'saved-group-name-invalid'
  /** A `groups.csv` group with too few or too many lifts, a lift twice, or a position twice (#1742). */
  | 'saved-group-lifts-invalid'
  /** A `day-groups.csv` row whose day offset or a member's occurrence isn't a whole number, or a member with no lift (#1845). */
  | 'day-group-invalid'
  /** An `equipment.csv` row naming no checklist item, or one twice, or with no yes or no (#2287). */
  | 'equipment-invalid'
  | 'lift-name-invalid'
  | 'classification-invalid'
  | 'movement-profile-invalid'
  | 'bodyweight-invalid'
  /** A goal Review mapped onto a lift another row of the file sets a goal for (#1575). */
  | 'goal-lift-duplicate'
  | 'unexpected-error';

/** A single validation error from a CSV import attempt. */
export interface ImportError {
  /** 1-based data row number (excludes the header row). */
  row: number;
  /** Which field failed, if determinable. */
  field?: string;
  /** Machine-readable failure reason — see {@link ImportErrorCode}. */
  code: ImportErrorCode;
  message: string;
}

/**
 * The `ImportError.field` value used for an unrecognized lift name
 * (validateLiftImport.ts). Shared as a named constant — not a bare `'lift'`
 * string literal — so a UI keying an affordance off this value (e.g.
 * LiftRecordsImportForm's Smart Import Wizard link) can't silently stop
 * matching if the producing end is ever renamed, with no type error at
 * either end to catch it (issue #911 review). `ImportError.field` stays a
 * free-form `string`, not a full field-name union, since several other
 * validators (training-maxes, strength-goals, program-spec) each have their
 * own distinct field sets this constant does not attempt to enumerate.
 */
export const IMPORT_ERROR_FIELD_LIFT = 'lift' as const;

/**
 * The most row errors or skipped rows an import response lists (#928). A file can have up to
 * 5,000 rows, each with an error or a skip, so each list is cut to this many and sent with its
 * true total. The web shows the same number, with a note for the rest (#927).
 */
export const IMPORT_LIST_LIMIT = 20;

/** An import's row errors, cut to {@link IMPORT_LIST_LIMIT}, with what the cut leaves out (#928). */
export interface ImportErrorList {
  /** The first {@link IMPORT_LIST_LIMIT} errors, in row order. */
  errors: ImportError[];
  /** How many errors there were in all. */
  errorTotal: number;
  /** Each code among all the errors, once, so a check for one kind of error sees past the cut. */
  errorCodes: ImportErrorCode[];
}

/**
 * The 400 body of an import that refuses a file: a message, and for a validation failure the rows'
 * errors as an {@link ImportErrorList}. A file that couldn't be read has the message alone.
 */
export type ImportRejectionBody = { message: string } & Partial<ImportErrorList>;

/** A row that was silently skipped because its natural key already exists. */
export interface SkippedRecord {
  /**
   * 1-based data row number, counting only data rows (the CSV header is excluded).
   * Row 1 is the first data row immediately after the header.
   */
  row: number;
  /**
   * Stringified natural key identifying the skipped set, in the format:
   * `"<macrocycleNum>:<workoutNum>:<YYYYMMDD>:<lift>:<setNum>"`
   *
   * All components use the canonical (post-import, post-slot-map) values. `date`
   * is part of the key (issue #884): two sets can otherwise legitimately share
   * the same (macrocycleNum, workoutNum, lift, setNum) tuple on different real
   * calendar dates and must not be treated as duplicates of each other.
   * Example: `"3:2:20260817:bench-press:1"` means macrocycle 3, workout 2,
   * 2026-08-17, bench-press, set 1.
   *
   * For matching, not display: the lift's segment is its id. Show `label`.
   */
  naturalKey: string;
  /**
   * The skipped set as a person reads it, naming the lift rather than its id
   * (issues #1158, #1162). Same wording as the row's `ImportDelta.label` on the Review step.
   */
  label: string;
}

/** Response body for a successful POST /programs/:program/lift-records/import. */
export interface ImportLiftRecordsResponse {
  /** Number of rows actually inserted (excludes duplicates that were skipped). */
  written: number;
  /**
   * Rows that were not inserted because their natural key already exists in the database.
   * Empty array when there are no duplicates.
   *
   * Note: lift abbreviations (e.g. "Bench P.") are resolved to canonical lift IDs
   * (e.g. "bench-press") before the natural key is computed, so the values here
   * reflect the stored canonical IDs, not the original CSV values.
   *
   * Programs do not restrict which lifts may be imported. Preloaded template programs
   * become custom programs when edited; custom programs have no lift restrictions.
   *
   * The first {@link IMPORT_LIST_LIMIT} only (#928); `skippedTotal` counts them all.
   */
  skipped: SkippedRecord[];
  /** How many rows were skipped in all. */
  skippedTotal: number;
}

// ---------------------------------------------------------------------------
// Smart File Import (multi-type wizard) — #477
// ---------------------------------------------------------------------------

/**
 * The destinations the Smart Import wizard can route a CSV to. Mirrors the CSV files Download My
 * Data writes: lift history, training maxes, strength goals, a program spec, and the lifter's
 * barbell complexes (#1514), custom lifts (#1531) and saved supersets and circuits (`groups`,
 * #1742). Those three belong to the lifter, not a program, so their imports ignore the program
 * they're made in. A program's day groups (`day-groups`, #1845) belong to the program the import is
 * made in, as its spec does. The lifter's equipment list (`equipment`, #2287) belongs to the lifter
 * too, and is the one kind that updates a single stored value.
 */
export type ImportKind =
  | 'lift-records'
  | 'training-maxes'
  | 'strength-goals'
  | 'program-spec'
  | 'complexes'
  | 'custom-lifts'
  | 'groups'
  | 'day-groups'
  | 'equipment';

/** Confidence bucket for a classification, derived from per-type thresholds. */
export type ImportConfidenceBucket = 'high' | 'medium' | 'low';

/** A rejected classification candidate, surfaced under "Other possibilities considered". */
export interface ImportAlternative {
  type: ImportKind;
  /** This candidate's own confidence (0–1), independent of the winner's. */
  confidence: number;
  /** True when this candidate scored within a small margin of the winner. */
  closeCall: boolean;
}

/**
 * Result of running the signal-based classifier over a parsed CSV table.
 *
 * `type` is `null` only when no candidate cleared its per-type auto-accept
 * threshold (a low-confidence / no-winner result); the wizard then asks the
 * user to pick a destination or skip the file. It never auto-routes.
 */
export interface ImportClassification {
  type: ImportKind | null;
  /** Winning candidate's confidence (0–1); the top score even when below auto-accept. */
  confidence: number;
  bucket: ImportConfidenceBucket;
  /** Human-readable explanations of the signals that fired ("Why this classification"). */
  reasons: string[];
  /** Other destinations considered, ranked by their own confidence. */
  alternatives: ImportAlternative[];
}

/**
 * Row-level status for the interactive REVIEW step (Phase 3).
 *
 * `undated`: a lift-record row with no date, under the Assign step (#1253). It can't be placed
 * in a macrocycle, so it's left out of the import and counted, rather than held at the
 * incomplete-row gate. Excluding it at Review changes nothing it would write.
 */
export type ImportRowStatus = 'ok' | 'incomplete' | 'ambiguous' | 'undated';

/** A single before→after row in a preview diff, formatted for display. */
export interface ImportDelta {
  /** Stable identity of the affected entity (lift id, spec-row natural key, …). */
  key: string;
  /** Display label (e.g. "Back Squat", "Week 1, Day 1 · Bench Press (#1)"). */
  label: string;
  /** The program week, on program-spec deltas only, so Review can group rows by week (#1948). */
  week?: number;
  kind: 'create' | 'update' | 'skip';
  /** Prior stored value, present for updates and skips; absent for creates. */
  before?: string;
  /** Incoming value from the imported file. */
  after?: string;
  /** Phase 3: row health; undefined means 'ok'. */
  status?: ImportRowStatus;
  /**
   * Why the row is not 'ok', from the first of its validation errors. An incomplete row has no
   * `after` to show, so without this the Review table says only "incomplete" and the lifter can't
   * tell a bad date from a missing weight (#1402). A skipped complex says why it is skipped, such
   * as a name the account already uses, and a program-spec row naming a complex the account
   * doesn't have says so (#1514).
   */
  message?: string;
  /**
   * Phase 3: 1-based position among the parsed rows (used by liftOverrides and
   * `__row_<rowIndex>` excludeKeys on commit). It is the CSV data row for lift records. It
   * isn't for program specs, which parse sorted, or strength goals, which skip non-lift
   * rows, so don't display it for those. Absent on training-max deltas, which are sorted by date.
   */
  rowIndex?: number;
  /** Phase 3: original unresolved lift name, populated on 'ambiguous' rows. */
  originalLift?: string;
  /**
   * The row's Date Updated, `YYYY-MM-DD`, on training-max deltas only. The wizard sends it back
   * at commit, so a stored max keeps the file's date (#1128).
   */
  date?: string;
  /**
   * On a training-max delta, the file's own spelling of the lift when the row writes a stored
   * max spelled another way ("Back Squat" in the file updating a stored "Squat"), so Preview can
   * name both (#3518). Absent when the file's spelling is the stored one.
   */
  fileLift?: string;
}

/** Aggregate counts plus per-row deltas for a previewed import. */
export interface ImportPreview {
  creates: number;
  updates: number;
  skips: number;
  /**
   * Incomplete or ambiguous rows in the file as uploaded. The commit rejects the file until
   * each is fixed or excluded. The wizard's Preview step tracks the user's fixes on top of this.
   */
  unresolved: number;
  deltas: ImportDelta[];
  /**
   * Lift-records files only: skipped rows whose weight or reps differ from the stored set they
   * paired with. The stored set stays as it is, so the file's change isn't applied (decision 13).
   */
  changed?: number;
  /** Training-max rows under different spellings of one lift; absent when there are none. */
  spellingCollisions?: ImportSpellingCollision[];
  /** Strength-goal rows under different spellings of one lift; absent when there are none. */
  goalSpellingCollisions?: ImportGoalSpellingCollision[];
  /**
   * Program-spec, complexes and strength-goal files only: each lift name the account doesn't know,
   * in file order, which Review maps to a lift and the commit sends as `liftNames` (#1575). Absent
   * when there are none.
   */
  unknownLifts?: ImportUnknownLift[];
}

/** A lift name a file uses that resolves to no lift on the account (#1575). */
export interface ImportUnknownLift {
  /** The name as the file writes it. */
  spelling: string;
  /**
   * The preview deltas whose rows use it, never empty. Once all of them are excluded, it needs no
   * lift.
   */
  keys: string[];
}

/**
 * Rows of one training-max file that spell one lift differently (`Squat` and `Back Squat`), so
 * they can't all apply as its max. The user can keep any of them as a custom lift (#1135).
 */
export interface ImportSpellingCollision {
  /** The lift's identity: its catalog id. */
  key: string;
  /** Display name of the lift. */
  label: string;
  /** The newest row for each spelling, most recent first. */
  rows: {
    spelling: string;
    /** The stored `lift` this row writes to. Two rows can share one, and the first stores. */
    lift: string;
    weight: number;
    dateUpdated: string;
  }[];
}

/**
 * Rows of one strength-goal file that spell one lift differently, so they can't all apply as its
 * goal. The user can keep any of them as a custom lift, through `liftOverrides` (#1169).
 */
export interface ImportGoalSpellingCollision {
  /** The lift's identity: its catalog id. */
  key: string;
  /** Display name of the lift. */
  label: string;
  /** One entry per spelling, in file order. */
  rows: {
    spelling: string;
    /** The stored `lift` this spelling writes to. Two can share one, and the first stores. */
    lift: string;
    /** The goal from this spelling's first row, as a preview shows it. */
    value: string;
    /** Every row with this spelling, as positions among the parsed rows. */
    rowIndexes: number[];
  }[];
}

/**
 * Response for `POST /programs/:program/import?mode=preview` — writes nothing.
 *
 * `destination` is the resolved target: the classifier winner when it clears its
 * auto-accept threshold, the client's `?destination=` override otherwise, or
 * `null` when the result is low-confidence and no override was supplied (in which
 * case `preview` is also `null` and the wizard prompts for a manual pick).
 */
/**
 * A single column mapping from a source CSV header to a canonical destination field.
 * Returned in `ImportPreviewResponse.columnMappings` when a destination is resolved.
 */
export interface ColumnMapping {
  /** Original CSV column header from the uploaded file (empty string for unmapped required fields). */
  sourceHeader: string;
  /** Canonical destination field key (e.g., "lift", "weight", "date"); empty when no match found. */
  destinationField: string;
  /** Confidence score (0–1) that this mapping is correct. */
  confidence: number;
  /** True if this field must be mapped before the user can proceed to REVIEW. */
  required: boolean;
  /** Human-readable note about data transformations that will be applied (normalization, split, etc.). */
  transformationNote?: string;
  /**
   * The other destination fields that meet this requirement in place of `destinationField`
   * — a one-of group, such as a program spec stating its per-set drop as either
   * `WT Decrement %` or `Weight %`. Set only on a required field the file has no column
   * for; the Map columns gate is met when a column is pointed at any one of them (#1442).
   */
  satisfiedBy?: string[];
  /** Up to 2 alternative field matches with lower confidence (omitted when no alternatives exist). */
  alternatives?: Array<{
    field: string;
    confidence: number;
  }>;
}

export interface ImportPreviewResponse extends ImportErrorList {
  classification: ImportClassification;
  destination: ImportKind | null;
  /**
   * Column mappings computed for each source header, present only when destination is resolved.
   * Each entry maps one CSV column to a canonical field with a confidence score.
   * Unmapped required fields appear with `sourceHeader: ''` and `confidence: 0`.
   */
  columnMappings: ColumnMapping[] | null;
  preview: ImportPreview | null;
  /**
   * Per-row validation errors for the resolved destination, surfaced as data (not a 400), cut to
   * {@link IMPORT_LIST_LIMIT} with `errorTotal` and `errorCodes` for all of them.
   */
  errors: ImportError[];
  /**
   * Phase 3: split destination preview, populated when lift-records rows are
   * automatically routed to a second destination (e.g. 1RM Test rows → Training Maxes).
   */
  split?: {
    destination: ImportKind;
    preview: ImportPreview;
  };
  /**
   * Whether `IMPORT_ASSIGN_ENABLED` is on (#1253). When it is, a lift-records file goes through
   * the Assign step, so its program, macrocycle and workout columns aren't required. Absent
   * means off.
   */
  assignEnabled?: boolean;
}

/**
 * Counts returned by an idempotent batch import write — shared by every commit
 * destination and by the per-kind repository write methods (so commit counts come
 * from the write result itself, not a separate pre-read).
 */
export interface ImportWriteResult {
  /** Rows newly inserted. Re-running the same file yields 0 (idempotent). */
  created: number;
  /** Rows whose prior value was overwritten (upsert kinds only; 0 for append-only lift records). */
  updated: number;
  /** Rows skipped because they were identical to the stored value / a duplicate. */
  skipped: number;
}

/** Response for `POST /programs/:program/import?mode=commit`. */
export interface ImportCommitResponse extends ImportWriteResult {
  destination: ImportKind;
  /**
   * Phase 3: UUID of the ImportBatch record. Every commit returns one: a failed batch save fails
   * the commit (#1288). Typed nullable because the Assign commit sets it in a branch the compiler
   * can't follow.
   */
  batchId: string | null;
  /**
   * Phase 3: counts for rows automatically split to a second destination
   * (e.g. 1RM Test lift-records rows committed to Training Maxes).
   */
  split?: { destination: ImportKind; created: number; updated: number; skipped: number };
  /**
   * Per-row detail for rows skipped during commit, mirroring the legacy
   * `POST /programs/:program/lift-records/import` endpoint's
   * `ImportLiftRecordsResponse.skipped` (issue #891). Populated only when
   * `destination === 'lift-records'` (always present there, possibly empty)
   * — the other three destinations are upsert kinds where "skipped" means
   * "identical to the already-stored value" rather than "blocked by a
   * distinct pre-existing row", so a natural-key skip list isn't meaningful
   * for them yet; the field is absent (not an empty array) for those.
   *
   * `row` is 1-based within the batch actually committed (after any Phase 3
   * `excludeKeys`/`splitDest` filtering already applied upstream) — for a
   * plain commit using neither, it matches the original CSV data-row number.
   *
   * The first {@link IMPORT_LIST_LIMIT} only (#928); `skippedDetailTotal` counts them all.
   */
  skippedDetail?: SkippedRecord[];
  /**
   * How many rows `skippedDetail` lists before the cut; present with it. Not `skipped`: a row that
   * loses the insert race counts as skipped but has no detail (see `buildSkippedDetail`).
   */
  skippedDetailTotal?: number;
  /** Lift records only: skipped rows that differ from the stored set they paired with, which stays as stored. */
  changed?: number;
  /** Present when the commit stored an Assign breakdown (#1254). */
  assigned?: ImportAssignedCounts;
  /**
   * Each lift this commit wrote a set for in the program it was made in, once, as stored (a lift
   * id, such as `bench-press`). The import result asks which of them have no training max
   * (`GET …/training-maxes/missing?lifts=…` takes ids) (#1246, #1273). Present only when
   * `destination === 'lift-records'`; sets written to another program or as non-cycle workouts
   * aren't listed, since that program's list wouldn't count them.
   */
  lifts?: string[];
}

/**
 * Response for `POST /programs/:program/import?mode=dry-run`: the counts a commit with
 * the same inputs would return. Nothing is written (#1123). It refuses what that commit would
 * refuse, with the same status and body: a row error, or a program-spec import to a built-in
 * program (400) or one the user doesn't own (404) (#1160).
 */
export interface ImportDryRunResponse extends ImportWriteResult {
  destination: ImportKind;
  /** Counts for rows split to a second destination, as on {@link ImportCommitResponse}. */
  split?: { destination: ImportKind; created: number; updated: number; skipped: number };
  /** As on {@link ImportCommitResponse}; with an Assign breakdown it's `assigned.changed` instead. */
  changed?: number;
  /** Present when the dry run took an Assign breakdown (#1254). */
  assigned?: ImportAssignedCounts;
}

/**
 * Query of `GET /users/me/export/lift-records` and its `/parts` (#1308, proposal decision 22).
 * Every field narrows the sets; none means all of them. `macrocycle` is a macrocycle's stable id,
 * so it names the program too. Dates are `YYYY-MM-DD`, and both ends are included.
 */
export interface LiftRecordExportQuery {
  program?: string;
  macrocycle?: string;
  from?: string;
  to?: string;
}

/**
 * Which part of a split sets download to send, as query-string values: `part` counts from 1, and
 * `split` is the value the parts listing returned. A `split` that has changed since is a 409.
 */
export interface LiftRecordPartQuery {
  part?: string;
  split?: string;
}

/** Query for GET /users/me/export/lift-records: the filter and the part. */
export interface LiftRecordExportDownloadQuery extends LiftRecordExportQuery, LiftRecordPartQuery {}

/** One file of a filtered sets download: at most the importer's row limit, cut between macrocycles. */
export interface LiftRecordExportPart {
  /** From 1, oldest first, the order to upload them in. */
  part: number;
  rows: number;
  /** Its first and last set's dates, `YYYY-MM-DD`. */
  from: string;
  to: string;
}

/** Response for `GET /users/me/export/lift-records/parts` (#1308). */
export interface LiftRecordExportPartsResponse {
  /** Sets the filter takes, across every part. */
  rows: number;
  /** Empty when the filter takes no sets. */
  parts: LiftRecordExportPart[];
  /**
   * Identifies this split. Pass it with each part's download: if a set was added or removed since,
   * the parts may have moved, so the download is refused with a 409 rather than miss a macrocycle.
   */
  split: string;
}

/**
 * The rows Clear data removes, per table (#1309, proposal decision 20). Setup stays: custom
 * programs and lifts, lift metadata, lift modifications, body weight, strength goals, focus
 * blocks, settings, missing-max answers and the account.
 */
export interface TrainingDataCounts {
  liftRecords: number;
  macrocycles: number;
  macrocycleDashboards: number;
  macrocycleScheduledWorkouts: number;
  trainingMaxes: number;
  trainingMaxHistory: number;
  /** Own maxes of lift modifications (#1153). */
  liftModificationMaxes: number;
  workoutDateOverrides: number;
  workoutSkipOverrides: number;
  workoutLiftOverrides: number;
  /** Workouts the lifter ended (#2850). */
  workoutEndMarks: number;
  focusDayStates: number;
  importBatches: number;
}

/**
 * Body of `POST /users/me/training-data/clear`: the counts the lifter confirmed, from
 * `GET /users/me/training-data/counts`. If any differs from what's stored when the request runs,
 * nothing is cleared and the response is a 409.
 */
export interface ClearTrainingDataRequest {
  counts: TrainingDataCounts;
}

/** A saved copy of cleared training data, which Restore puts back (#1309, decision 21). */
export interface DataSnapshotSummary {
  id: string;
  /**
   * What took it: Clear data, or an import that replaced stored history (#1182). An overwrite's
   * backup is restored by undoing that import, so deleting it ends that undo.
   */
  kind: 'clear' | 'overwrite';
  /** ISO timestamps. Nothing can read the snapshot once `expiresAt` has passed. */
  createdAt: string;
  expiresAt: string;
  counts: TrainingDataCounts;
}

/** Response for `POST /users/me/training-data/clear`. */
export interface ClearTrainingDataResponse {
  /** The snapshot saved before anything was cleared. */
  snapshot: DataSnapshotSummary;
}

/**
 * Response for `POST /users/me/snapshots/:id/restore`: the rows put back per table. A row whose
 * place is taken by something stored since the clear stays out, such as a program's dashboard or
 * a lift's training max, so these can be lower than the snapshot's counts. The snapshot is gone
 * once restored.
 */
export interface RestoreSnapshotResponse {
  restored: TrainingDataCounts;
}

/** What an import with an Assign breakdown does beyond the row counts (#1254). */
export interface ImportAssignedCounts {
  /** Macrocycles created: one per stretch with a new row that joins no stored macrocycle. */
  macrocycles: number;
  /** Stored macrocycles that a stretch's new rows joined, extending them (#1255, decision 14). */
  extended: number;
  /** Sessions stored as non-cycle workouts. */
  nonCycleSessions: number;
  /** Sessions the lifter left out. */
  excludedSessions: number;
  /** Rows with no date, left out (decision 16). */
  undatedRows: number;
  /** Rows skipped as duplicates whose weight or reps differ from the stored set, which stays as stored. */
  changed: number;
  /** One-rep-max rows split to training maxes and skipped as older than that program's current max. */
  splitOlderThanCurrent: number;
  /**
   * Modification ids an exported file's `Modifications` column named that its sets couldn't carry,
   * one per id per row (decision 22, #1308). That's an id the account no longer has, another
   * lift's modification, a repeat, a second one with its own max, or one past the per-set cap.
   * It counts the file's rows, so a row skipped as a duplicate still counts what it named.
   */
  droppedModifications: number;
}

/**
 * One confirmed macrocycle in an Assign breakdown (#1254, proposal decision 17). It names its
 * sessions by date, or for an exported file, whose macrocycles can share a date, by the file's
 * program and macrocycle number.
 */
export interface ImportBreakdownStretch {
  /** The program it's stored under. */
  program: string;
  /** Its session dates, `YYYY-MM-DD`. */
  dates?: string[];
  /**
   * An exported file's macrocycle for the stretch, in place of `dates`: the `fileGroup` and
   * `fileMacrocycleNum` that `mode=assign` gave it. `group` is an opaque token to send back as
   * given, not a program.
   */
  file?: { group: string; macrocycleNum: number };
  status: MacrocycleStatus;
  /** The lifter chose `status` (or the export's `Status` column did), so no rule may change it. */
  statusChosen: boolean;
}

/**
 * The lifter's confirmed Assign breakdown, sent as the `breakdown` field of a lift-records
 * `mode=dry-run` or `mode=commit` (#1254). Every dated session is in one stretch, in
 * `excludedDates` or in `nonCycleDates`. A file's `non-cycle` rows needn't be listed.
 */
export interface ImportBreakdown {
  stretches: ImportBreakdownStretch[];
  excludedDates: string[];
  nonCycleDates: string[];
  /** The run to continue as the current macrocycle, when the lifter chose to (#1180). */
  continue?: ImportBreakdownContinue;
  /**
   * Replace stored history instead of adding to it (#1182, proposal decision 19), with the counts
   * the lifter confirmed. When what's stored no longer gives these counts, nothing is written and
   * the response is a 409 `overwrite-counts-changed`.
   */
  overwrite?: { scope: ImportOverwriteScope; counts: ImportOverwriteCounts };
}

/**
 * What an overwrite replaces (#1182, proposal decision 19).
 *
 * - `all`: every set and macrocycle in every program, current ones with their schedules and
 *   overrides, and every non-cycle workout.
 * - `imported`: `imported` macrocycles and their sets, and the non-cycle sets an import created.
 *   `live` and `legacy` macrocycles and non-cycle sets recorded by hand stay.
 * - `range`: every set dated `from` to `to` (`YYYY-MM-DD`, both included), whatever its origin. A
 *   macrocycle left with no sets goes; one that keeps some is shortened.
 */
export type ImportOverwriteScope =
  | { kind: 'all' }
  | { kind: 'imported' }
  | { kind: 'range'; from: string; to: string };

/** What an overwrite would remove, which the lifter confirms before it runs (#1182). */
export interface ImportOverwriteCounts {
  /** Sets removed, non-cycle sets among them. */
  sets: number;
  /** Macrocycles removed. */
  macrocycles: number;
  /** Of those, current macrocycles, which go with their schedules and overrides. */
  current: number;
  /** Macrocycles that lose sets in a date range and stay, with their dates recomputed. */
  shortened: number;
}

/**
 * Response for `GET /programs/:program/import/overwrite-counts` (#1182): what the scopes that need
 * no input would remove. Assign reads it when the lifter picks Replace.
 */
export interface ImportOverwriteCountsResponse {
  all: ImportOverwriteCounts;
  imported: ImportOverwriteCounts;
}

/** Response for `GET /programs/:program/import/overwrite-counts?from=&to=` (#1182): a date range's counts. */
export interface ImportOverwriteRangeCountsResponse {
  range: ImportOverwriteCounts;
}

/**
 * Continuing the file's latest run as the current macrocycle (#1180, proposal decisions 2 and 10).
 * The run is stored `live` and `in-progress`, whatever its stretch's status says.
 */
export interface ImportBreakdownContinue {
  /** Index into `stretches` of the run: the one that ends last. */
  stretch: number;
  /**
   * The id of the program's live macrocycle the lifter agreed to end ({@link AssignContinueOffer.live}).
   * Required when the program has one with sets: without it the commit is refused.
   */
  endLive?: string;
  /**
   * The id of the program's live macrocycle with no sets, which the lifter agreed to remove (#1354),
   * in place of `endLive`. Required when the program has one.
   */
  removeLive?: string;
  /**
   * The training maxes to overwrite, each with the weight to store: the computed value or one the
   * lifter entered. A lift left out keeps its max. Each lift with no max must be here.
   */
  maxes: Array<{ lift: string; weight: number }>;
}

/** A suggested macrocycle's status at the Assign step (proposal decisions 6 and 7). */
export type AssignStretchStatus = 'in-progress' | 'completed' | 'overran' | 'abandoned';

/** Why a stretch starts where it does: `segmentLiftHistory`'s `StretchStartReason`. */
export type AssignStartReason =
  | { kind: 'first-session' }
  | { kind: 'gap'; days: number }
  | { kind: 'previous-run-finished' }
  | { kind: 'program-column-changed'; from: string | null; to: string }
  | { kind: 'lift-outside-program'; lifts: string[] }
  | { kind: 'set-order-changed'; lifts: Array<{ lift: string; from: string; to: string }> }
  | { kind: 'previous-fits-no-program' }
  | { kind: 'workout-number-fell-back'; from: number; to: number }
  | { kind: 'file-macrocycle'; macrocycleNum: number };

/** Where a stretch's program came from: `segmentLiftHistory`'s `StretchProgramReason`. */
export type AssignProgramReason =
  | { kind: 'column'; value: string; known: boolean }
  | { kind: 'lifts'; tiedWith: string[]; bySetOrder: boolean }
  | { kind: 'source' };

/** Why a stretch has its suggested status: `segmentLiftHistory`'s `StretchStatusReason`. */
export type AssignStatusReason =
  | { kind: 'all-workouts-done' }
  | { kind: 'next-is-restart' }
  | { kind: 'next-is-different-program' }
  | { kind: 'next-is-unmatched' }
  | { kind: 'last-session-stale'; daysBeforeImport: number }
  | { kind: 'past-expected-length'; weeksSinceStart: number }
  | { kind: 'inside-expected-length'; weeksSinceStart: number }
  | { kind: 'open-ended' }
  | { kind: 'unmatched' };

/** One session (every row with one date) at the Assign step. Dates are `YYYY-MM-DD`. */
export interface AssignSession {
  date: string;
  /**
   * The session's workout number, the one the commit stores it under: its lowest `Workout #`;
   * for a session with none, the lowest number above the session before it that the stretch's
   * file numbers don't use and no earlier blank session took (counting from 1 before the first
   * number); and in a stretch with no numbers, its position (#1297).
   */
  workoutNum: number | null;
  /** Display names of the session's lifts, in file order, each once. */
  lifts: string[];
  /** Rows (sets) in the session. */
  sets: number;
}

/** A contiguous run of sessions the rules group into one suggested macrocycle. */
export interface AssignStretch {
  program: string;
  /** False when the stretch's lifts fit no known program; it's then stored under `program`, flagged unmatched. */
  matched: boolean;
  /** Lifts outside `program` that the lifter is asked to confirm. */
  liftsOutsideProgram: string[];
  /** The program the stretch would be once its lifts are confirmed. */
  candidateProgram: string | null;
  /** The file's own macrocycle number, when it has them. */
  fileMacrocycleNum: number | null;
  /**
   * With `fileMacrocycleNum`, the program group the file's rows were put in, which an export's
   * breakdown sends back as `file.group` (#1256). Null when the file has no numbers.
   */
  fileGroup: string | null;
  startDate: string;
  endDate: string;
  sessions: AssignSession[];
  completedWorkouts: number;
  /** Null for a custom program, which is open-ended, or an unmatched stretch. */
  expectedWorkouts: number | null;
  /** Null when the rules can't suggest one, so the lifter must choose. */
  status: AssignStretchStatus | null;
  /**
   * An exported file's `Status` for the stretch's rows (#1254, decision 22): a status the lifter
   * chose, which the wizard sends back with `statusChosen`. Null when the file has none.
   */
  fileStatus: MacrocycleStatus | null;
  reasons: { start: AssignStartReason; program: AssignProgramReason; status: AssignStatusReason };
  /** How the stretch, as suggested, meets what's already stored (#1255, decision 14). */
  stored: AssignStoredPlacement;
}

/**
 * How a suggested stretch meets the stored macrocycles (#1255, proposal decision 14). The commit
 * places the confirmed breakdown by the same rule, so an edited boundary can change it.
 *
 * - `new`: it would form a macrocycle of its own.
 * - `already-imported`: every row is already stored, so it writes nothing.
 * - `joins`: its `newWorkouts` new sessions join stored macrocycle `macrocycleNum` of its program.
 * - `overlaps`: its dates overlap stored macrocycles it can't join, so it forms its own.
 */
export type AssignStoredPlacement =
  | { kind: 'new' }
  | { kind: 'already-imported' }
  | { kind: 'joins'; macrocycleNum: number; newWorkouts: number }
  | { kind: 'overlaps'; macrocycles: Array<{ program: string; macrocycleNum: number }> };

/** A single-lift session inside a break, for the lifter to file (proposal decision 5). */
export interface AssignLoneSession {
  session: AssignSession;
  daysAfterPrevious: number | null;
  daysBeforeNext: number | null;
}

/** A conflict between a file's macrocycle numbers and its dates (proposal decision 8). Indexes are into `stretches`. */
export type AssignConflict =
  | { kind: 'gap-inside-number'; stretch: number; from: string; to: string; days: number }
  | { kind: 'numbers-overlap'; stretches: [number, number] };

/**
 * A lift in the file at the Assign step (#1212): the programs that plan it, so the step can list
 * the lifts a stretch's program doesn't, and the progression to preselect for each of those.
 */
export interface AssignLift {
  /** Its display name, as `AssignSession.lifts` has it. */
  name: string;
  /** The `lift_metadata` row a progression change is saved to (`PATCH /lifts/:lift/metadata`). */
  metadataLift: string;
  /** Ids of the `programs` whose spec plans it. */
  programs: string[];
  /** Its progression with no program row: its own value, else the lifter's default, else the catalog's. */
  progression: LiftProgressionType;
}

/** A program a stretch can be assigned to. */
export interface AssignProgramOption {
  id: string;
  /** A custom program's name. Null for a built-in, which the client names from its own catalog. */
  name: string | null;
  /** Workouts in one run; null for a custom program, which is open-ended. */
  workouts: number | null;
  weeks: number;
}

/**
 * Response for `POST /programs/:program/import?mode=assign` (#1253): the rules' grouping of a
 * lift-records file into suggested macrocycles, from its dates, after Review's exclusions and
 * lift overrides (proposal decision 16). Nothing is written.
 */
export interface ImportAssignResponse {
  /** The import date the statuses were judged against, `YYYY-MM-DD`. */
  importDate: string;
  /** Dated sessions, counting lone, non-cycle and unnumbered ones. */
  sessions: number;
  stretches: AssignStretch[];
  lone: AssignLoneSession[];
  /** Sessions whose `Program` is `non-cycle`, stored as non-cycle workouts. */
  nonCycle: AssignSession[];
  /** In a file with macrocycle numbers, sessions with no number to take, for the lifter to file. */
  unnumbered: AssignSession[];
  conflicts: AssignConflict[];
  /** Rows with no date: left out of the import and counted. */
  undatedRows: number;
  /** The file is this app's own export, so overlapping numbers don't block (decision 8). */
  exported: boolean;
  programs: AssignProgramOption[];
  /** Every lift in the file's dated rows, once each (#1212). */
  lifts: AssignLift[];
  /**
   * One-rep-max rows split to training maxes (decision 10), judged against the max of the
   * program covering each row's date. Present only when the request asks for the split.
   */
  split?: { changes: number; olderThanCurrent: number };
  /**
   * Whether an LLM can add suggestions to this grouping (#1174, proposal decision 12), and whose:
   * null when `IMPORT_SUGGESTIONS_PROVIDER` isn't set, which is how the wizard tells Off from
   * Unavailable. Nothing is sent to it until the lifter answers yes.
   */
  suggestions: { provider: string } | null;
  /**
   * The offer to continue the last stretch as the current macrocycle (#1180, decision 2), or null
   * when it can't be: it needs a known program with workouts left and a last session no more than
   * 14 days before `importDate`, and none of its rows may already be stored. Off until chosen.
   */
  continue: AssignContinueOffer | null;
}

/** See {@link ImportAssignResponse.continue}. */
export interface AssignContinueOffer {
  /** Index into `stretches`: the last. The offer holds only while its sessions and program are as suggested. */
  stretch: number;
  /** The program's live macrocycle, which continuing ends, or null when the program has none. */
  live: { id: string; macrocycleNum: number; sets: number } | null;
  /** Each lift the program plans, in its order (decision 10). */
  maxes: AssignContinueMax[];
}

/** A lift's training max at the continue offer (#1180, decision 10). */
export interface AssignContinueMax {
  /** The lift as its max is stored, which the breakdown sends back. */
  lift: string;
  /** Its display name. */
  name: string;
  /** Its current training max, or null with none. */
  current: number | null;
  /**
   * The max the run's sets give it, lower ones included, or null when no set of the run moves it.
   * A lift with no max starts from zero, so null there means the lifter has to enter one.
   */
  computed: number | null;
}

/**
 * Most sets one suggestion request carries (proposal decision 11). Sized so a request fits a
 * 32,768-token context with the output cap free: the #1175 comparison measured about 22.5 tokens a
 * set (1,390 sets, 31,200 tokens), so 1,300 sets at {@link IMPORT_SUGGESTION_TOKENS_PER_SET} leaves
 * room for the answer. 1,500 did not (#1348).
 */
export const IMPORT_SUGGESTION_MAX_SETS = 1300;
/** Context window the suggestion models are sized for. */
export const IMPORT_SUGGESTION_CONTEXT_TOKENS = 32_768;
/** Estimated prompt tokens per set sent, rounded up from the measured 22.5 (#1348). */
export const IMPORT_SUGGESTION_TOKENS_PER_SET = 23;
/** Suggestion requests each user may make per hour (proposal decision 12). */
export const IMPORT_SUGGESTION_HOURLY_LIMIT = 10;
/** Supplement AI suggestions a lifter may request per hour (#1381). */
export const SUPPLEMENT_SUGGESTION_HOURLY_LIMIT = 20;
/**
 * Supplement label lookups a lifter may request per hour, counted per API process (#1381). The form
 * asks on each pause in typing, and an uncached lookup makes up to four requests to the NIH label
 * database.
 */
export const SUPPLEMENT_LABEL_LOOKUP_HOURLY_LIMIT = 60;
/** How long the model gets to answer a suggestion request, with no retries (proposal decision 12). */
export const IMPORT_SUGGESTION_DEADLINE_MS = 60_000;

/** What a lone or unnumbered session can be filed as at the Assign step. */
export type ImportSuggestionSessionChoice = 'earlier' | 'later' | 'non-cycle' | 'exclude';

/**
 * One LLM suggestion for the Assign step (#1174, proposal decision 12's table). Each is anchored to
 * session dates (`YYYY-MM-DD`) of the rules' grouping it was asked about, so the wizard can tell
 * when the lifter's own edits have left it out of date. Nothing changes until the lifter accepts one.
 *
 * - `boundary`: accepting adds (`add`) or removes (`remove`) a boundary at a session date.
 * - `lone`: answers a decision 5 flag for the lone or unnumbered session on `date`.
 * - `note`: changes nothing. It can only be dismissed.
 *
 * There are no status or program suggestions: in the #1175 comparison they were never helpful and
 * often harmful (#1346).
 */
export type ImportSuggestion =
  | { kind: 'boundary'; action: 'add' | 'remove'; date: string; reason: string }
  | { kind: 'lone'; date: string; choice: ImportSuggestionSessionChoice; reason: string }
  | { kind: 'note'; from: string | null; to: string | null; text: string };

/**
 * Why the server dropped a suggestion the model returned (#1174):
 * - `malformed`: not a suggestion of a known kind with the fields it needs, or a response that
 *   wasn't JSON at all (counted once).
 * - `unknown-lift`: it names a lift that isn't in the file.
 * - `out-of-range`: its date isn't a session it can apply to, its status or program isn't one
 *   the lifter could choose, or it would change nothing.
 */
export type ImportSuggestionDropReason = 'malformed' | 'unknown-lift' | 'out-of-range';

/**
 * Response for `POST /programs/:program/import/suggestions` (#1174). The rules' grouping never
 * waits on this or changes with it.
 *
 * - `off`: no provider is configured, so nothing was sent.
 * - `limited`: the lifter has used this hour's {@link IMPORT_SUGGESTION_HOURLY_LIMIT} requests.
 * - `too-large`: even with summaries, the file is over {@link IMPORT_SUGGESTION_MAX_SETS} sets.
 * - `unavailable`: the provider failed or ran past its deadline.
 * - `ready`: the suggestions that passed validation, and how many were dropped and why.
 */
export type ImportSuggestionsResponse =
  | { status: 'off' }
  | { status: 'limited'; retryAfterMinutes: number }
  | { status: 'too-large'; sets: number; limit: number }
  | { status: 'unavailable'; reason: 'timeout' | 'error' }
  | {
      status: 'ready';
      provider: string;
      notesSent: boolean;
      /** Sessions sent as a summary (date, lift names and top set) rather than every set. */
      summarizedSessions: number;
      suggestions: ImportSuggestion[];
      dropped: Record<ImportSuggestionDropReason, number>;
    };

/** Phase 3: Response for `POST /programs/:program/import/:batchId/undo`. */
export interface ImportUndoResponse {
  batchId: string;
  /** Rows successfully restored to their pre-import state (or deleted if newly created). */
  restored: number;
  /**
   * How many of `restored` the undo removed, because the import created them (#3460). The rest
   * were put back as they were before the import.
   */
  removed: number;
  /** Rows skipped because they have been edited since the import (post-edit guard). */
  skipped: number;
  /** Detail on rows that were flagged (key + reason for each). */
  flagged: Array<{ key: string; reason: string }>;
}

/**
 * One import that touched a program's macrocycles, from `GET /programs/:program/import/batches`
 * (#1257), so the import can be undone after leaving the wizard. An import through the Assign
 * step that wrote to several programs is undone as a whole, through its Source program's batch:
 * `id` and `program` name that batch, whichever program's list it appears in.
 */
export interface ImportBatchSummary {
  /** The batch to undo: `POST /programs/{program}/import/{id}/undo`. */
  id: string;
  program: string;
  /** When the import was committed, as an ISO 8601 timestamp. */
  createdAt: string;
  /** The listed program's macrocycles the import created or added sets to, by id. */
  macrocycleIds: string[];
}

/**
 * One training-maxes import of a program, from
 * `GET /programs/:program/import/batches?destination=training-maxes` (#1405), so it can be undone
 * after leaving the wizard.
 */
export interface TrainingMaxImportBatchSummary {
  /** The batch to undo: `POST /programs/{program}/import/{id}/undo`. */
  id: string;
  program: string;
  /** When the import was committed, as an ISO 8601 timestamp. */
  createdAt: string;
  /**
   * The lifts whose maxes the import created or changed, sorted, by stored name or custom-lift id
   * (#3302). This API always sends it; it is optional because an API from before #3302, which a
   * phone on a newer build can still reach, sends none.
   */
  lifts?: string[];
}

/** Request body for `POST /programs/:program/import/google-sheet` (#1111). */
export interface GoogleSheetImportRequest {
  /** A Google Sheets link (any tab) or a bare spreadsheet ID. */
  url: string;
}

/** One worksheet of a fetched Google Sheets workbook, classified for import. */
export interface GoogleSheetTab {
  /** Worksheet (tab) name as shown in Google Sheets. */
  name: string;
  /** Non-empty rows in the tab, including the header row. */
  rowCount: number;
  classification: ImportClassification;
  /**
   * The kind the tab is offered as: `classification.type` when the classifier
   * auto-accepted one, otherwise the top-scoring kind for a medium- or
   * high-confidence tab (the user confirms it, as in the CSV path's manual pick),
   * otherwise `null`.
   */
  suggestedKind: ImportKind | null;
  /**
   * The tab as CSV text, ready to send to the Smart Import preview/commit
   * endpoint as a file. `null` when the tab is not importable; `skipReason` says why.
   */
  csv: string | null;
  /** Why the tab can't be imported (unrecognized, or over a row, width or file-size cap); `null` when it can. */
  skipReason: string | null;
}

/** Response for `POST /programs/:program/import/google-sheet` (#1111). */
export interface GoogleSheetWorkbookResponse {
  tabs: GoogleSheetTab[];
}

// ---------------------------------------------------------------------------
// Custom Lifts
// ---------------------------------------------------------------------------

/** Serialized custom lift as returned by the API. `userId` is intentionally omitted. */
export interface CustomLiftResponse {
  id: string; // uuid — the REST key
  name: string;
  classification: LiftClassification;
  movementProfile: MovementProfile;
  isBodyweightComponent: boolean;
  isCustom: true;
  createdAt: string; // ISO 8601 date string
  /** Present only on a deleted (archived) lift, which `GET /lifts/custom/:id` still returns. */
  archivedAt?: string;
}

/** Request body for POST /lifts/custom. */
export interface CreateCustomLiftRequest {
  name: string;
  classification: LiftClassification;
  movementProfile?: MovementProfile;
  isBodyweightComponent?: boolean;
}

/** Request body for PATCH /lifts/custom/:id. All fields optional. */
export interface UpdateCustomLiftRequest {
  name?: string;
  classification?: LiftClassification;
  movementProfile?: MovementProfile;
  isBodyweightComponent?: boolean;
}

// ---------------------------------------------------------------------------
// Lift Modifications
// ---------------------------------------------------------------------------

/** Serialized lift modification as returned by the API. `userId` is intentionally omitted. */
export interface LiftModificationResponse {
  id: string; // uuid — the REST key
  /** The lift's id: a catalog id, or a custom lift's uuid. */
  lift: string;
  name: string;
  description: string;
  maxMode: LiftModificationMaxMode;
  /** True when a set that has it on records an amount (#2156). */
  takesAmount: boolean;
  /** The amount the logger offers when no earlier set had one; null for none. */
  defaultAmount: number | null;
  createdAt: string; // ISO 8601 date string
}

/**
 * Response of GET /lifts/modifications/by-lift: each lift's modifications, keyed by the name it was
 * asked under, so two spellings of one lift each get the same entries (#1242).
 */
export type LiftModificationsByLiftResponse = Record<string, LiftModificationResponse[]>;

/**
 * A modification as a logged set names it. It carries the name so an archived modification is
 * still named on the sets that used it, though the list no longer shows it.
 */
export interface LiftModificationRef {
  id: string;
  name: string;
  /** What the set carried of it, when the modification takes an amount and the set recorded one (#2156). */
  amount?: number;
}

/** Request body for POST /lifts/modifications. */
export interface CreateLiftModificationRequest {
  /** The lift, under any name it resolves by, such as `Bench Press` or `bench-press`. */
  lift: LiftName;
  name: string;
  description?: string;
  maxMode?: LiftModificationMaxMode;
  /** Whether a set records an amount with it. Default false. */
  takesAmount?: boolean;
  /** The amount to offer when no earlier set had one. Only with `takesAmount`. */
  defaultAmount?: number;
}

/** Request body for PATCH /lifts/modifications/:id. All fields optional. */
export interface UpdateLiftModificationRequest {
  name?: string;
  description?: string;
  maxMode?: LiftModificationMaxMode;
  takesAmount?: boolean;
  /** `null` takes the default away. Turning `takesAmount` off clears it too. */
  defaultAmount?: number | null;
}

// ---------------------------------------------------------------------------
// Lift aliases (#1574)
// ---------------------------------------------------------------------------

/**
 * A lifter's alias as GET /lifts/aliases returns it: the sheet's spelling, the lift's id, and `lift`,
 * that lift's current name to show. The import commit saves aliases from its `rememberLifts` field.
 */
export interface LiftAliasResponse {
  id: string;
  name: string;
  liftId: string;
  lift: string;
}

// ---------------------------------------------------------------------------
// Barbell complexes (#1495)
// ---------------------------------------------------------------------------

/** Serialized complex definition as returned by the API. `userId` is intentionally omitted. */
export interface BarbellComplexResponse {
  id: string; // uuid — the REST key, and what a program row names as `complex:<id>`
  name: string;
  components: ComplexComponentResponse[];
  /** Its interval timing (#1556), or `null` for none. */
  interval: ComplexInterval | null;
  /**
   * Its own training max in lbs (#1571), or `null` for none. When set it is the complex's training
   * max in place of its weakest component's.
   */
  trainingMax: number | null;
  createdAt: string; // ISO 8601 date string
  /**
   * `true` for a built-in complex (#1818), defined in code for every lifter: it can't be edited or
   * deleted, and plans from its weakest component's max. Absent for the lifter's own.
   */
  builtIn?: true;
}

/**
 * A complex's component as the API returns it: `lift` as stored (a custom lift's id), and `name`,
 * the lift's current name to show. A custom lift deleted since has the name `Deleted lift`.
 */
export interface ComplexComponentResponse extends ComplexComponent {
  name: string;
}

/** Request body for POST /lifts/complexes. Each component's lift must be a lift. */
export interface CreateBarbellComplexRequest {
  name: string;
  components: ComplexComponent[];
  /** Interval timing (#1556); absent or `null` for none. */
  interval?: ComplexInterval | null;
  /** Its own training max in lbs (#1571); absent or `null` for none. */
  trainingMax?: number | null;
}

/**
 * Request body for PATCH /lifts/complexes/:id. Components, when given, replace the list. `interval`
 * absent keeps the stored timing, `null` clears it.
 */
export interface UpdateBarbellComplexRequest {
  name?: string;
  components?: ComplexComponent[];
  interval?: ComplexInterval | null;
  /** Its own training max in lbs (#1571): absent keeps it, `null` clears it. */
  trainingMax?: number | null;
}

// ---------------------------------------------------------------------------
// Saved supersets and circuits (#1742)
// ---------------------------------------------------------------------------

/**
 * A saved superset or circuit as the API returns it. `userId` is left out. Two lifts are a
 * superset and three or more a circuit (`groupKindOf` in core), so the kind isn't sent.
 */
export interface SavedGroupResponse {
  id: string;
  name: string;
  /** In the order they are done. */
  lifts: SavedGroupLiftResponse[];
  createdAt: string; // ISO 8601 date string
}

/**
 * A saved group's lift as the API returns it: `lift` as stored (a custom lift's id), and `name`,
 * the lift's current name to show. A custom lift deleted since has the name `Deleted lift`.
 */
export interface SavedGroupLiftResponse {
  lift: string;
  name: string;
}

/** Request body for POST /lifts/groups. Each lift must be a lift, and none twice. */
export interface CreateSavedGroupRequest {
  name: string;
  lifts: string[];
}

/** Request body for PATCH /lifts/groups/:id. `lifts`, when given, replaces the list. */
export interface UpdateSavedGroupRequest {
  name?: string;
  lifts?: string[];
}

// ---------------------------------------------------------------------------
// Proposed additions (#2846, #2853)
// ---------------------------------------------------------------------------

/** A proposed addition as the API returns it. `userId` is left out. */
export interface ProposedAdditionResponse {
  id: string;
  /** As stored: a catalog lift's name or a custom lift's id. */
  lift: string;
  /** The lift's current name to show. A custom lift deleted since has the name `Deleted lift`. */
  liftName: string;
  /** The custom program it would go in, or null. */
  programId: string | null;
  /** The program editor's 1-based day number, or null. Always null when `programId` is. */
  day: number | null;
  note: string | null;
  createdAt: string; // ISO 8601 date string
}

/**
 * Request body for POST /proposed-additions. `lift` is a catalog or custom lift's name (or a custom
 * lift's id). `day` needs `programId`, which must be one of the caller's custom programs.
 */
export interface CreateProposedAdditionRequest {
  lift: string;
  programId?: string | null;
  day?: number | null;
  note?: string | null;
}

/**
 * Request body for PATCH /proposed-additions/:id. A field left out keeps its value; `null` clears
 * it. Clearing `programId` clears `day` too.
 */
export interface UpdateProposedAdditionRequest {
  lift?: string;
  programId?: string | null;
  day?: number | null;
  note?: string | null;
}

// ---------------------------------------------------------------------------
// Program-day groups (#1743)
// ---------------------------------------------------------------------------

/**
 * A program-day group as the API returns it: a superset or circuit the lifter made for every
 * workout on one day of a program. `userId` is left out.
 */
export interface ProgramDayGroupResponse {
  id: string;
  program: string;
  /** The program day's offset in its week, as the program's spec rows and the workout response name it. */
  offset: number;
  /** In the order they were picked; the workout lists them in the day's order. */
  lifts: ProgramDayGroupLiftResponse[];
  createdAt: string; // ISO 8601 date string
}

/**
 * A program-day group's member as the API returns it: `lift` as stored (a custom lift's id), the
 * lift's current `name` to show (`Deleted lift` for a custom lift deleted since), and which
 * occurrence of it on the day, present only above 0.
 */
export interface ProgramDayGroupLiftResponse {
  lift: string;
  name: string;
  occurrence?: number;
}

/** One member of a program-day group in a request: a lift, and its occurrence on the day (omit for 0). */
export interface ProgramDayGroupLiftRequest {
  lift: string;
  occurrence?: number;
}

/**
 * Request body for POST /programs/:program/day-groups. The offset must be a day of the program,
 * the lifts 2 to 10 with none twice, and none of them already in another group of the same day.
 */
export interface CreateProgramDayGroupRequest {
  offset: number;
  lifts: ProgramDayGroupLiftRequest[];
}

/**
 * A modification's own training max in one program (#1153), from
 * GET /programs/:program/modification-maxes. Only a modification whose `maxMode` is `own` has one.
 */
export interface ModificationMaxResponse {
  modificationId: string;
  weight: number;
  unit: WeightUnit;
  dateUpdated: string; // ISO 8601 date string
}

/** Request body for PUT /programs/:program/modification-maxes/:modificationId. */
export interface PutModificationMaxRequest {
  weight: number;
}
