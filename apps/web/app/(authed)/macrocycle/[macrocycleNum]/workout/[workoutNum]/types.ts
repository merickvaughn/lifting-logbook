import type { LiftingProgramSpecResponse, LiftRecordResponse, SetResponse, WeightUnit } from '@lifting-logbook/types';
import type { FinishedComplex, FinishedLift } from '@lifting-logbook/core';
import type { ComplexPlan, ProgressionPlan } from '@lifting-logbook/view-models';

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
  'id' | 'weight' | 'reps' | 'notes' | 'modifications' | 'holdsMax' | 'plannedWeight' | 'loggedBodyWeight'
> &
  Pick<SetResponse, 'storedLift'>;

export interface WorkingSetData {
  setNum: number;
  /** Total planned load (barbell: bar weight; BW-component: targetLoad). */
  totalLoad: number;
  reps: number;
  amrap: boolean;
  /** Pre-populated when a logged record already exists for this set. */
  existing?: LoggedSet;
}

export interface LiftData {
  lift: string;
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
   * the row (#1211), so a re-plan keeps its type.
   */
  plan?: { spec: LiftingProgramSpecResponse; liftMax: number; progression?: ProgressionPlan };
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
   * What Finish workout's training-max reset reads for the lift (#1580): its rule, target, load
   * share and max, and the weight each set is planned at. Absent where no reset is offered.
   */
  resetBasis?: Omit<FinishedLift, 'lift' | 'added' | 'logged'>;
}

export interface WorkoutLoggerProps {
  program: string;
  macrocycleNum: number;
  /**
   * The macrocycle's stable id, sent with every write and used to key drafts, so a page left
   * open across a renumbering can't write into another macrocycle (#1198).
   */
  macrocycleId?: string;
  workoutNum: number;
  /** ISO date string for this workout (used when creating lift records). */
  date: string;
  lifts: LiftData[];
  hasBodyweightComponent: boolean;
  isReadOnly: boolean;
  /**
   * Body weight in lbs already recorded for this workout's date, if any.
   * page.tsx normalizes from the stored per-record unit so this is always lbs —
   * every added-load calculation subtracts it from an lbs plan load.
   * When set, the bodyweight gate is skipped and this value is used directly.
   * When null, the gate fires whenever `hasBodyweightComponent` is true and none has been entered,
   * including after a swap or + Lift brings a bodyweight lift in (unless isReadOnly).
   */
  initialBodyWeight: number | null;
  /**
   * Global weight-unit display preference. Planned and logged weights are
   * rendered in this unit; the working-set weight input and everything submitted
   * stay in lbs (lift records have no per-record unit), while body weight is
   * entered and persisted in this unit. Display preference only — see
   * docs/standards/training-max-precision.md.
   */
  unit: WeightUnit;
  /**
   * Each modification's own max in this program, in lbs, by modification id (#1153). `null` when
   * the read failed: an `own` toggle then plans from the lift's max and says why.
   */
  ownMaxes: Readonly<Record<string, number>> | null;
  /**
   * The workout's complex slots (#1495), each logged on a card of its own (#1496). They are kept
   * out of `lifts`, so nothing is logged under a `complex:<id>` key.
   */
  complexes?: ComplexSlot[];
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
  /** Which complex slot of the workout it is, from 0, which places its sets (`complexSetKey`). */
  ordinal: number;
  logged: LoggedComplexSet[];
  /** Whether the details page times the workout (`isTimeable`), so the card links a timed complex there. */
  timerAvailable: boolean;
  /**
   * What Finish workout's complex-max reset reads (#1594): the complex's id and own max, its row's
   * load share and increment, and its planned working weights. Absent where no reset is offered.
   */
  resetBasis?: Omit<FinishedComplex, 'logged'> & { complexId: string; trainingMax: number };
}
