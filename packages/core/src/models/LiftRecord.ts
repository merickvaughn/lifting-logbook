import { LiftName } from '@lifting-logbook/types';

// LiftRecord interface for individual workout log entries
export interface LiftRecord {
  program: string;
  macrocycleNum: number;
  workoutNum: number;
  date: Date;
  lift: LiftName;
  /**
   * Which occurrence of `lift` in its workout the set belongs to, from 0; absent
   * means 0. A program can plan one lift twice in a day, and each occurrence logs
   * its own sets (#1027). See `liftOccurrences`.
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
   * The barbell complex this set was done in, by name; absent for an ordinary set (#1494). A
   * complex set never moves or estimates a training max (`movesLiftMax`).
   */
  complex?: string;
  /** Which round of {@link complex} the set belongs to, from 1; absent when the source doesn't say. */
  complexRound?: number;
  /**
   * The set never moves a training max, the lift's or a modification's own (#1578): an extra set
   * past the plan, a set of a lift added for the day, or a set whose max the lifter decided at
   * Finish workout. It still counts for PRs and volume, and still informs a missing max's
   * estimate. Absent means false.
   */
  holdsMax?: boolean;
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
