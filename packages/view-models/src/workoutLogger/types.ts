import type { GroupTiming, LiftingProgramSpecResponse, LiftRecordResponse, SetResponse, WeightUnit } from '@lifting-logbook/types';
import type {
  ComplexMaxResetProposal,
  FinishedComplex,
  FinishedLift,
  MaxResetProposal,
} from '@lifting-logbook/core';
import type { ComplexPlan, ProgressionPlan, StagePlan } from '../workoutPlan';

// The workout logger's data (#1666): what the page hands the logger, and the day's changes it keeps.
// Moved from apps/web so web and mobile log a workout from the same shapes.

export interface WarmUpSetData {
  /** Number of reps for this warm-up set. */
  reps: number;
  /**
   * Total planned load in lbs (TM × pct, MROUND'd).
   * For bodyweight-component lifts this is the total load —
   * the UI derives added weight after the bodyweight gate.
   */
  totalLoad: number;
}

/**
 * What the logger needs from an already-logged set: the id to PATCH, and the
 * values it displays and pre-fills, with the modifications that were on (#1152). Sourced from `SetResponse` on the
 * workout itself (issue #978), so the page no longer fetches the whole macrocycle's
 * lift records to recover them; a freshly logged `LiftRecordResponse` is a
 * structural superset and flows into the same slot.
 */
export type LoggedSet = Pick<
  LiftRecordResponse,
  | 'id'
  | 'weight'
  | 'reps'
  | 'notes'
  | 'modifications'
  | 'holdsMax'
  | 'overTime'
  | 'plannedWeight'
  | 'loggedBodyWeight'
  | 'setStyle'
  | 'stages'
  | 'setGroup'
> &
  Pick<SetResponse, 'storedLift'>;

export interface WorkingSetData {
  setNum: number;
  /** Total planned load (barbell: bar weight; BW-component: targetLoad). */
  totalLoad: number;
  reps: number;
  amrap: boolean;
  /**
   * Nothing is planned or lifted yet to offer, so the set's weight and reps open empty rather than
   * at `totalLoad` and `reps`: a round of a group on a non-cycle workout (#1745).
   */
  blank?: true;
  /**
   * The reps the set's form opens at in place of `reps`, which stays the target: a work/rest
   * round's reps last time (#2150, `workRestPrefill`).
   */
  prefillReps?: number;
  /** Pre-populated when a logged record already exists for this set. */
  existing?: LoggedSet;
  /**
   * The stages the program plans for the set (#1741): on the last working set of a row with a
   * last-set plan, which opens with them filled in.
   */
  stagePlan?: StagePlan;
}

export interface LiftData {
  lift: string;
  /** The lifter's own how-to video link (#2293), which wins over the catalog's; absent when unset. */
  demoUrl?: string;
  /**
   * Which occurrence of `lift` in the workout, from 0 (`WorkoutLiftResponse.occurrence`);
   * absent means 0. A program can plan one lift twice in a day, and each occurrence logs
   * its own sets, so the logger keys a set by occurrence as well as lift (#1027).
   */
  occurrence?: number;
  isBodyweightComponent: boolean;
  /**
   * For bodyweight-component lifts, the warm-up implement name shown
   * above the warm-up set list (e.g. "lat pulldown", "dips").
   */
  warmUpImplement?: string;
  /**
   * The activation movement the program gives the lift before its first set, such as "Banded
   * walk": the timer counts it down, so the logger names it too (#3067). Absent for none.
   */
  activation?: string;
  warmUpSets: WarmUpSetData[];
  workingSets: WorkingSetData[];
  /**
   * Set on a focus lift (#1060): its focus block's area and the prescription summary,
   * e.g. "3 × 10–12". Absent on a planned lift.
   */
  focus?: { area: string; summary: string };
  /**
   * The lift's spec row and its own max, so turning on an `own` modification can re-plan it
   * without a fetch (#1153). Absent where nothing plans the lift: a focus lift, or one with no spec
   * row, which toggles label but don't re-plan. `progression` is what the page planned it by besides
   * the row (#1211), so a re-plan keeps its type. `unit` is the lifter's, so a re-planned barbell
   * set keeps to the same empty bar (#2094).
   */
  plan?: { spec: LiftingProgramSpecResponse; liftMax: number; unit?: WeightUnit; progression?: ProgressionPlan };
  /**
   * The modification ids the slot starts this lift on with (#1155), left out when none. Absent
   * after a Manage Lifts `replace` too: a modification belongs to one lift, so the slot's list
   * doesn't follow a swap, and the logger offers the replacement's own toggles.
   */
  startOn?: string[];
  /**
   * The lift's resolved progression type and increment, with or without a spec row. Finishing the
   * workout offers to set up a missing training max only for a lift that plans from one: any type
   * but `manual` (#1211, #1246). The increment steps that offer's weight input.
   */
  progressionRule?: Pick<ProgressionPlan['rule'], 'type' | 'increment'>;
  /**
   * Set on a lift added for the day (`WorkoutLiftResponse.added`, #1578). Its sets log with
   * `holdsMax`, so they move no max on their own (#1579).
   */
  added?: true;
  /**
   * The group the workout response plans the lift in (`WorkoutLiftResponse.group`, #1739, #1743):
   * a row's group or a program-day group, by its letter. Absent for a lift in none.
   */
  group?: string;
  /**
   * How the program's rows time that group (`WorkoutLiftResponse.groupTiming`, #2066): a time cap
   * the card counts down, or a round every interval. Absent for an untimed group or none.
   */
  groupTiming?: GroupTiming;
  /** The program-day group `group` comes from (`WorkoutLiftResponse.dayGroupId`, #1743). */
  dayGroupId?: string;
  /**
   * The lift whose slot this one took through a Manage Lifts `replace`, and which occurrence of it
   * (`WorkoutLiftResponse.replaces`, `replacesOccurrence`), so a pairing made for this workout
   * follows the swap (#1744).
   */
  replaces?: string;
  replacesOccurrence?: number;
  /**
   * What Finish workout's training-max reset reads for the lift (#1580): its rule, target, load
   * share and max, and the weight each set is planned at. Absent where no reset is offered.
   */
  resetBasis?: Omit<FinishedLift, 'lift' | 'added' | 'logged'>;
}

/**
 * A set logged in a complex, as the workout lists it under the complex's slot (#1496). `holdsMax`
 * marks a complex whose max Finish workout has already asked about (#1594).
 */
export type LoggedComplexSet = Pick<SetResponse, 'id' | 'setNum' | 'weight' | 'reps' | 'holdsMax'> & {
  /** The component lift, as stored. */
  lift: string;
  complexRound: number;
};

/** A complex slot as the logger shows it: what it is, its planned working weights in lbs, and its logged sets. */
export interface ComplexSlot {
  complex: ComplexPlan;
  tm: number;
  workWeights: number[];
  /**
   * The slot number its sets are stored under, from 0 (`complexSetKey`), unique in the workout: the
   * API's `complexSlot`, usually its place among the day's complexes (#1790).
   */
  ordinal: number;
  logged: LoggedComplexSet[];
  /** Whether the page's timer runs for the workout (not skipped, #2709), so a timed complex's card offers to time its rounds. */
  timerAvailable: boolean;
  /** The complex's place in the timer's plan, when the timer runs on the logger (#2709). */
  timerIndex?: number;
  /**
   * What Finish workout's complex-max reset reads (#1594): the complex's id and own max, its row's
   * load share and increment, and its planned working weights. Absent where no reset is offered.
   */
  resetBasis?: Omit<FinishedComplex, 'logged'> & { complexId: string; trainingMax: number };
}

/** A set added past the plan in the logger (#1579), prefilled from the set before it. */
export interface AddedSet {
  setNum: number;
  /** Total load in lbs, as a planned set's `totalLoad`. */
  totalLoad: number;
  reps: number;
}

/**
 * The day's changes to a workout's set list in the logger (#1579): sets added past the plan, by
 * lift occurrence key, and the set keys dropped from today's list. They write nothing to the API
 * until a set is logged, so they live on the device; a lost draft brings back the plan as it was.
 */
export interface WorkoutDayEdits {
  added: Record<string, AddedSet[]>;
  dropped: string[];
  /**
   * The sets Finish workout's max reset read for a lift the lifter answered when the answer held
   * none of them, as `id|weight|reps` (#1608), so finishing again doesn't ask about the same sets.
   * Kept on this device only.
   */
  answered?: string[];
  /**
   * Supersets and circuits made in the logger for this workout only (#1744). Kept on the device
   * until a set is logged; from then on the logged sets' `setGroup` holds the pairing too.
   */
  pairings?: DayPairing[];
}

/**
 * A superset or circuit the lifter made for this workout only (#1744): its label, which its sets
 * log as `setGroup`, and its lifts, each by its stored `lift` and its occurrence on the day.
 */
export interface DayPairing {
  label: string;
  members: { lift: string; occurrence?: number }[];
}

/**
 * A proposal with the ids of the logged sets in this workout that its answer holds: a lift's
 * (#1580), or a complex's (#1594), whose `lift` is the complex's name. A lift row that holds no set
 * also carries the sets it read, which the logger saves once answered (#1608); a complex row always
 * holds one.
 */
type Answered = { recordIds: readonly string[]; readSets: readonly string[] };
export type MaxResetRow =
  | (MaxResetProposal & Answered & { complexId?: undefined })
  | (ComplexMaxResetProposal & Answered & { lift: string; complexId: string });
