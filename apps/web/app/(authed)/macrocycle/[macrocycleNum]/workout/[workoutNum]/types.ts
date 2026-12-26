import type { LiftModificationsByLiftResponse, WeightUnit } from '@lifting-logbook/types';
import type { ComplexSlot, LiftData } from '@lifting-logbook/view-models';
import type { CustomLiftName } from '@/lib/liftNames';

// The logger's data shapes live in the view-model package, shared with mobile (#1666).
export type {
  ComplexSlot,
  LiftData,
  LoggedComplexSet,
  LoggedSet,
  WorkingSetData,
} from '@lifting-logbook/view-models';

export interface WorkoutLoggerProps {
  program: string;
  macrocycleNum: number;
  /**
   * The macrocycle's stable id, sent with every write and used to key drafts, so a page left
   * open across a renumbering can't write into another macrocycle (#1198).
   */
  macrocycleId?: string;
  workoutNum: number;
  /**
   * The workout's day in the program week (`WorkoutResponse.offset`), which + Group pairs lifts on
   * for every Day N (#1744). Absent where the program has no day for the workout.
   */
  offset?: number;
  /**
   * The Day N the labels name for `offset`, numbered as the program editor numbers its days
   * (`programDayNumber`), so Leangains' offsets 0, 2 and 4 are Days 1, 2 and 3 (#1744).
   */
  dayNumber?: number;
  /** The program week, which the header names with `dayNumber`: "Week 1, Day 1" (#1848). */
  week?: number;
  /** ISO date string for this workout (used when creating lift records). */
  date: string;
  lifts: LiftData[];
  /** The lifter's custom lifts, so the Finish dialog names a lift stored under its id (#1758). */
  customLifts?: readonly CustomLiftName[];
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
   * The workout date's weigh-in as recorded, in its own unit, which the Body weight row shows
   * (#2707). Absent when the day has none or the read failed.
   */
  dayWeighIn?: { weight: number; unit: WeightUnit };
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
   * Each lift's modifications by lift name, loaded with the page so their toggles don't push the
   * sets down after it opens (#2484). `null` or absent when that read failed or ran slow: the
   * logger then asks for them itself.
   */
  modifications?: LiftModificationsByLiftResponse | null;
  /**
   * The workout's complex slots (#1495), each logged on a card of its own (#1496). They are kept
   * out of `lifts`, so nothing is logged under a `complex:<id>` key.
   */
  complexes?: ComplexSlot[];
  /** The stored lift to open on (#2293). Absent, or not in the workout, it opens on the first. */
  openLift?: string;
  /**
   * A logged workout was just moved into this one (#2790): on opening, ask Finish workout's
   * training-max resets for its sets, and stay on the workout after.
   */
  askMaxesOnOpen?: boolean;
  /**
   * Each lift's place in the timer's plan by `occurrenceKey`, when the timer runs here (#2709): a
   * set's ▶ starts the timer at that set. Absent when the workout can't be timed.
   */
  timerPositions?: Readonly<Record<string, number>>;
}
