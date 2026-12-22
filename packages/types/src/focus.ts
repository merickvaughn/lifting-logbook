import type { MuscleGroup } from './domain';
import type { ProgressionType } from './progression';
import { STRENGTH_QUALITIES } from './strength-qualities';
import type { StrengthQuality } from './strength-qualities';

/**
 * Focus work (#1053): user-configured accessory blocks that target one muscle area, or one
 * strength quality (#2306), for a calendar month or quarter (or one period from a custom start date), on a timeline
 * separate from the program, layered onto every workout. See
 * docs/proposals/2026-10-24-focus-work-accessory-blocks.md.
 */

/** The areas a focus block can target, in the order the setup page lists them. */
export const FOCUS_AREAS = [
  'Shoulders',
  'Biceps',
  'Triceps',
  'Back',
  'Chest',
  'Calves',
  'Glutes',
  'Core',
  'Quads',
  'Hamstrings',
  'Forearms',
] as const;

export type FocusArea = (typeof FOCUS_AREAS)[number];

/** What a focus block can target: a muscle area or a strength quality, areas first. */
export const FOCUS_TARGETS = [...FOCUS_AREAS, ...STRENGTH_QUALITIES] as const;

export type FocusTarget = (typeof FOCUS_TARGETS)[number];

/** True when a focus target is a strength quality rather than a muscle area. */
export function isStrengthQuality(target: FocusTarget): target is StrengthQuality {
  return (STRENGTH_QUALITIES as readonly FocusTarget[]).includes(target);
}

/**
 * The {@link MuscleGroup}s each focus area covers. A planned lift "trains the area" when
 * one of its primary muscles is in this list.
 */
export const FOCUS_AREA_MUSCLES: Readonly<Record<FocusArea, readonly MuscleGroup[]>> = {
  Shoulders: ['Front Delts', 'Side Delts', 'Rear Delts'],
  Biceps: ['Biceps'],
  Triceps: ['Triceps'],
  Back: ['Lats', 'Upper Back', 'Traps', 'Lower Back'],
  Chest: ['Chest'],
  Calves: ['Calves'],
  Glutes: ['Glutes'],
  Core: ['Core'],
  Quads: ['Quads'],
  Hamstrings: ['Hamstrings'],
  Forearms: ['Forearms'],
};

/**
 * How long a block runs: a month, a quarter, or a macrocycle (#2672). A `macrocycle` block runs
 * from its start to its `end`, the last workout of the macrocycle starting on `macrocycleStart`.
 */
export const FOCUS_PERIODS = ['monthly', 'quarterly', 'macrocycle'] as const;
export type FocusPeriod = (typeof FOCUS_PERIODS)[number];

/**
 * `calendar` snaps the block to the calendar month or quarter containing `start`;
 * `custom` runs one period from `start` itself.
 */
export const FOCUS_ALIGNS = ['calendar', 'custom'] as const;
export type FocusAlign = (typeof FOCUS_ALIGNS)[number];

/**
 * How a block picks its lifts each workout:
 * - `rules` — every eligible pool lift;
 * - `rotate` — one lift per workout, cycling through the pool (Always lifts on top);
 * - `fixed` — the first eligible lift every workout;
 * - `pick` — eligible lifts are offered as suggestions and the user chooses.
 */
export const FOCUS_SELECTIONS = ['rules', 'rotate', 'fixed', 'pick'] as const;
export type FocusSelection = (typeof FOCUS_SELECTIONS)[number];

/**
 * What a block does when the day's planned lifts already train its area:
 * swap to complementary lifts, one set fewer per lift, skip, or do it anyway.
 * A strength quality's block does it only to the lifts that share a primary muscle
 * with a planned one.
 */
export const FOCUS_OVERLAPS = ['swap', 'reduce', 'skip', 'anyway'] as const;
export type FocusOverlap = (typeof FOCUS_OVERLAPS)[number];

/**
 * What a block does in a workout of a deload week (#2234):
 * - `none` — plans as in any other week;
 * - `reduce` — half the sets per lift, rounded up, never below 1 (core's `deloadSets`);
 * - `skip` — no focus work that day.
 */
export const FOCUS_DELOADS = ['none', 'reduce', 'skip'] as const;
export type FocusDeload = (typeof FOCUS_DELOADS)[number];

/** A block's deload choice until the lifter picks one: plans as before the choice existed. */
export const DEFAULT_FOCUS_DELOAD: FocusDeload = 'none';

/**
 * How a pool lift's sets are prescribed and progress: the shared `PROGRESSION_TYPES`
 * a focus block can use (#1213). `linear` and `amrap_gated` are left out, as nothing in a
 * focus block plans or records a session the way they read one.
 */
export const FOCUS_PROGRESSION_TYPES = ['double', 'manual', 'percent_wave', 'rpe'] as const satisfies readonly ProgressionType[];
export type FocusProgression = (typeof FOCUS_PROGRESSION_TYPES)[number];

/**
 * A catalog program's progression style a pool lift can run in place of its block's progression
 * (#2540): a reverse pyramid (RPT, Leangains), 10x10 (German Volume Training), or the 5/3/1
 * wave (Wendler, #2570). Each sets the lift's sets, reps and set weights, and how its training
 * max rises; core holds the numbers.
 */
export const FOCUS_STYLES = ['reverse_pyramid', 'ten_by_ten', 'wave_531'] as const;
export type FocusStyle = (typeof FOCUS_STYLES)[number];

/** What happens when a block ends: prompt the user, or roll into `nextArea` automatically. */
export const FOCUS_ON_ENDS = ['prompt', 'autoroll'] as const;
export type FocusOnEnd = (typeof FOCUS_ON_ENDS)[number];

/**
 * When a pool lift is used:
 * - `auto` — follows the block's selection mode;
 * - `always` — added every workout, on top of the selection;
 * - `rule` — only when `ruleLift` is not planned that day;
 * - `swap` — only as another lift's overlap swap target;
 * - `off` — never.
 */
export const FOCUS_INCLUDES = ['auto', 'always', 'rule', 'swap', 'off'] as const;
export type FocusInclude = (typeof FOCUS_INCLUDES)[number];

/** Date-derived block status. Never stored. */
export type FocusBlockStatus = 'queued' | 'active' | 'ended';

/** A block's own timer, in seconds. */
export interface FocusTimer {
  prep: number;
  set: number;
  rest: number;
}

/** One lift in a block's pool, with its prescription inputs. */
export interface FocusPoolEntry {
  lift: string;
  include: FocusInclude;
  /** For `include: 'rule'`: skip this lift on days this lift is planned. */
  ruleLift: string;
  /**
   * For `include: 'rule'`: the pool lift to do instead on days `ruleLift` is planned. Empty or
   * absent skips this lift, as before.
   */
  ruleInstead?: string;
  /** On overlap with `overlap: 'swap'`: the pool lift to do instead. Empty keeps this lift. */
  swapTo: string;
  sets: number;
  /** Bottom of the rep range (double progression). */
  repsLow: number;
  /** Top of the rep range; the rep target for the other progressions. */
  repsHigh: number;
  /**
   * Working weight for `double` and `manual` progression. Directly known: never rounded.
   * Under `double`, the weight `lastReps` were done at.
   */
  weight: number;
  /**
   * Training max for `percent_wave` progression. Raised by the increment when the block's
   * auto-roll successor is created. With a `style`, the max the style's sets are worked out
   * from, recorded from the last session.
   */
  trainingMax: number;
  /**
   * A program's progression style this lift runs instead of the block's progression (#2540).
   * Absent follows the block.
   */
  style?: FocusStyle;
  /**
   * The day (ISO date) week 1 of a `wave_531` lift's wave began (#2570). The API sets it when the
   * lift is put on the wave (its block's start, if later) and keeps it on later saves, and on a
   * block queued to follow one where the lift is on the wave. A rollover successor copies it.
   */
  waveStart?: string;
  /**
   * What a `wave_531` lift's training max rises by once per wave (#2595), set on the Focus setup
   * page. Absent uses core's `defaultWaveRaise`: 5 for an upper-body lift, 10 for a lower-body one.
   */
  waveRaise?: number;
  /**
   * What the max rose by when a wave's week 3 was last recorded (#2595): the raise in force then.
   * The rest of that wave takes this back, so changing `waveRaise` mid-wave moves only the next
   * one. Absent on a max raised before #2595, which takes back the current raise instead.
   */
  lastRaise?: number;
  /** Percent of `trainingMax` for `percent_wave` progression (0–100). */
  percent: number;
  /** Target RPE for `rpe` progression. */
  rpe: number;
  /**
   * Reps from the last session at `weight`. Under `double` progression, every one at
   * `repsHigh` plans the next session at `weight` plus the increment.
   */
  lastReps?: readonly number[];
  /**
   * The day (ISO date) of the session `lastReps` came from. A session is recorded once, so
   * a weight edited after it stands until a later session is logged (#1221).
   */
  lastDate?: string;
}

export interface FocusBlock {
  id: string;
  /** Blocks that roll into one another share a series. */
  series: string;
  /** What the block trains: a muscle area, or a strength quality (#2306). */
  area: FocusTarget;
  period: FocusPeriod;
  /** Unused by a `macrocycle` block, which runs from `start` to `end`. */
  align: FocusAlign;
  /** ISO date (YYYY-MM-DD). */
  start: string;
  /**
   * For a `macrocycle` block only: the start date (ISO) of the macrocycle the block lasts for
   * (#2672). Absent on any other block.
   */
  macrocycleStart?: string;
  /**
   * For a `macrocycle` block only: its last day (ISO). The API sets it on every read to the last
   * scheduled workout of the lifter's macrocycle starting on `macrocycleStart`, or that
   * macrocycle's end date when it ended sooner; until that macrocycle exists, it is the date saved
   * with the block. Absent on any other block.
   */
  end?: string;
  selection: FocusSelection;
  overlap: FocusOverlap;
  /** What a deload week does to this block's focus work. */
  deload: FocusDeload;
  progression: FocusProgression;
  /** 1 is the highest priority. */
  priority: number;
  timer: FocusTimer;
  onEnd: FocusOnEnd;
  /** What an auto-roll successor targets. */
  nextArea: FocusTarget | null;
  pool: FocusPoolEntry[];
}

/** The advisory daily focus guide. Going over suggests a trim; nothing is blocked. */
export interface FocusBudget {
  sets: number;
  minutes: number;
}

/** Where focus work sits relative to the planned lifts on a workout. */
export const FOCUS_PLACEMENTS = ['before', 'after', 'interleave'] as const;
export type FocusPlacement = (typeof FOCUS_PLACEMENTS)[number];

/** A user's per-workout adjustments to focus work. */
export interface FocusDayState {
  /** Selection mode overrides for this workout, by block id. */
  modes: Record<string, FocusSelection>;
  /** Lifts chosen in `pick` mode, by block id. */
  picks: Record<string, string[]>;
  /** Lifts trimmed for this workout, by block id. */
  trims: Record<string, string[]>;
  placement: FocusPlacement;
  /** Interleaved order of lift ids, when the user has reordered. */
  order: string[] | null;
  /** True when the user chose to keep everything despite being over the guide. */
  dismissed: boolean;
}

// ---------------------------------------------------------------------------
// API contracts (#1056)
// ---------------------------------------------------------------------------

/**
 * The API's bounds on focus blocks and the daily focus guide. The DTOs validate against
 * them, and the setup page's steppers stop at them, so the page never offers a value the
 * API rejects.
 */
export const FOCUS_LIMITS = {
  MAX_POOL: 20,
  MAX_LIFT_NAME: 100,
  MAX_SETS: 20,
  MAX_REPS: 100,
  MAX_WEIGHT: 5000,
  // A wave lift's raise per wave (#2595): Wendler's are 5 and 10.
  MIN_WAVE_RAISE: 2.5,
  MAX_WAVE_RAISE: 50,
  MAX_TIMER_SEC: 3600,
  // Priorities count down from 1 among the blocks that are not ended (FocusController).
  MAX_PRIORITY: 1000,
  MAX_GUIDE_SETS: 100,
  MAX_GUIDE_MINUTES: 600,
} as const;

/** The daily focus guide when the user has not set one, as in the prototype. */
export const DEFAULT_FOCUS_BUDGET: Readonly<FocusBudget> = { sets: 9, minutes: 20 };

/** The timer a new focus block starts with, as in the prototype. */
export const DEFAULT_FOCUS_TIMER: Readonly<FocusTimer> = { prep: 10, set: 45, rest: 60 };

/** Where focus work sits on a workout until the user moves it, as in the prototype. */
export const DEFAULT_FOCUS_PLACEMENT: FocusPlacement = 'after';

/**
 * A day state with no adjustments: what a workout reads as before anything is saved. A
 * fresh object on every call, so no caller can mutate another's.
 */
export function emptyFocusDayState(): FocusDayState {
  return { modes: {}, picks: {}, trims: {}, placement: DEFAULT_FOCUS_PLACEMENT, order: null, dismissed: false };
}

/**
 * A focus block as stored. `version` goes up by one with every update to the block, so a
 * client that sends back the version it loaded is refused when someone else's write landed
 * since (ADR-039, Amendment 7).
 */
export interface StoredFocusBlock extends FocusBlock {
  version: number;
}

/**
 * The `code` of the 409 a `PATCH /focus/blocks/:id` gets when its `version` is not the
 * block's current one: the block changed after the client read it.
 */
export const FOCUS_BLOCK_STALE_CODE = 'focus-block-stale';

/** A focus block as the API returns it, with its derived status and date range. */
export interface FocusBlockResponse extends StoredFocusBlock {
  /** Derived from the dates and the request's `today`; never stored. */
  status: FocusBlockStatus;
  /** First day of the block, inclusive (ISO date). */
  rangeStart: string;
  /** Last day of the block, inclusive (ISO date). */
  rangeEnd: string;
}

/**
 * Creates a focus block. `series` defaults to the new block's own id, starting a series of
 * its own; pass an existing series to queue a block after one that is running. `priority`
 * defaults to one below the current lowest-priority block.
 */
export interface CreateFocusBlockRequest {
  series?: string;
  area: FocusTarget;
  period: FocusPeriod;
  align: FocusAlign;
  /** ISO date (YYYY-MM-DD). */
  start: string;
  /** Required with `period: 'macrocycle'`, refused otherwise: see `FocusBlock.macrocycleStart`. */
  macrocycleStart?: string;
  /**
   * Required with `period: 'macrocycle'`, refused otherwise: the block's last day until its
   * macrocycle starts (see `FocusBlock.end`). On or after `start`.
   */
  end?: string;
  selection: FocusSelection;
  overlap: FocusOverlap;
  /** Defaults to `DEFAULT_FOCUS_DELOAD`. */
  deload?: FocusDeload;
  progression: FocusProgression;
  priority?: number;
  timer: FocusTimer;
  onEnd: FocusOnEnd;
  nextArea: FocusTarget | null;
  pool: FocusPoolEntry[];
}

/**
 * Replaces any of a focus block's fields. `series` is fixed; `priority` changes by reorder.
 * `period: 'macrocycle'` is accepted only on a block that already has it, whose macrocycle dates
 * stay as they are; another period clears them (#2672).
 * `version`, when sent, must be the block's current version, or the update is refused with
 * a 409 whose code is `FOCUS_BLOCK_STALE_CODE` and nothing is written. Without it the update
 * is not checked.
 */
export type UpdateFocusBlockRequest = Partial<
  Omit<CreateFocusBlockRequest, 'series' | 'priority' | 'macrocycleStart' | 'end'>
> & {
  version?: number;
};

/** Every focus block id, in priority order, highest first. */
export interface ReorderFocusBlocksRequest {
  ids: string[];
}

export type FocusSettingsResponse = FocusBudget;
export type UpdateFocusSettingsRequest = FocusBudget;

/** A focus lift's prescription. Mirrors core's `FocusPrescription`. */
export type FocusPrescriptionResponse =
  | {
      progression: 'double';
      sets: number;
      repsLow: number;
      repsHigh: number;
      weight: number;
      lastReps: readonly number[] | null;
      /** Every last rep reached `repsHigh`, so `weight` is up by the increment. */
      progressed: boolean;
    }
  | { progression: 'manual'; sets: number; reps: number; weight: number }
  | { progression: 'percent_wave'; sets: number; reps: number; weight: number; percent: number; trainingMax: number }
  | { progression: 'rpe'; sets: number; reps: number; rpe: number; repsInReserve: number }
  | FocusStylePrescriptionResponse;

/** A lift running a program's style (#2540). Mirrors core's style prescription. */
export interface FocusStylePrescriptionResponse {
  progression: 'style';
  style: FocusStyle;
  sets: number;
  /** Each set's rep target, in the order the sets are done. */
  reps: readonly number[];
  /** Each set's weight, in the order the sets are done. */
  weights: readonly number[];
  /** The set done all-out (1-based), or null when none is. */
  amrapSet: number | null;
  trainingMax: number;
  lastReps: readonly number[] | null;
  /** The last session met the style's rule, so the weights are up by the increment. */
  progressed: boolean;
  /** For the 5/3/1 wave, the week of the wave planned (1-4, 4 the deload; #2570). */
  waveWeek?: number;
  /**
   * For the 5/3/1 wave, the training max this wave's weeks plan from: `trainingMax`, less a raise
   * this wave already earned, which waits for the next wave (#2582).
   */
  waveMax?: number;
  /**
   * For the 5/3/1 wave, what the max rises by once week 3 is logged: the entry's raise, or once it
   * is logged, what it rose by (#2582, #2595).
   */
  waveRaise?: number;
}

export interface FocusPlanItemResponse {
  lift: string;
  sets: number;
  /** Set count before an overlap Reduce took one off. */
  reducedFrom?: number;
  /** The pool lift an overlap Swap replaced. */
  swappedFrom?: string;
  /** The pool lift a rule's substitute (`ruleInstead`) replaced. */
  insteadOf?: string;
  /** Set count before a deload week's Reduce halved it. */
  deloadFrom?: number;
  /**
   * True when the lift doesn't train the block's area, or isn't one of its strength quality's
   * lifts (#2702). Absent when it does, or when that can't be told.
   */
  offTarget?: boolean;
  entry: FocusPoolEntry;
  prescription: FocusPrescriptionResponse;
}

export interface FocusPlanGroupResponse {
  block: FocusBlockResponse;
  /** The selection mode used today: the day's override, or the block's own. */
  mode: FocusSelection;
  items: FocusPlanItemResponse[];
  /**
   * `deload`: a deload week's Skip; its `detail` is empty. `standIn`, on a `rule` skip: the lift
   * that would have stood in, when it is already on today's list (#2539).
   */
  skipped: {
    lift: string;
    reason: 'rule' | 'rotation' | 'fixed' | 'overlap' | 'deload';
    detail: string;
    standIn?: string;
  }[];
  /** The block's deload choice when the workout is in a deload week; null in any other week. */
  deload: FocusDeload | null;
  /** In `pick` mode, the lifts offered to choose from. Empty otherwise. */
  suggestions: FocusPoolEntry[];
  overlap: { lifts: string[]; mode: FocusOverlap } | null;
  /** Lifts the user trimmed for this workout. */
  trimmed: string[];
}

/** One workout's focus work: the active focus blocks with the day's saved state applied. */
export interface FocusDayPlanResponse {
  program: string;
  macrocycleNum: number;
  workoutNum: number;
  /** The user's calendar day the plan was computed for (ISO date). */
  today: string;
  /** The workout's planned lifts after overrides, by name. */
  plannedLifts: string[];
  budget: FocusBudget;
  dayState: FocusDayState;
  groups: FocusPlanGroupResponse[];
  sets: number;
  seconds: number;
  /** Over the daily guide on sets or minutes. Advisory only. */
  over: boolean;
  suggestion: { blockId: string; lift: string; sets: number; seconds: number } | null;
}

/** Totals for a focus block from the user's logged lift records. */
export interface FocusBlockSummaryResponse {
  blockId: string;
  rangeStart: string;
  rangeEnd: string;
  /** Distinct days with at least one pool-lift set. */
  sessions: number;
  sets: number;
  /** Sum of weight × reps. */
  volume: number;
  prs: { lift: string; weight: number; reps: number; previousWeight: number; previousReps: number }[];
}
