import type { LastSetPlan, ProgressionType, SetStage, SetStyle } from "@lifting-logbook/types";
import { roundToDisplay } from "../../utils/weightUnit";
import { offeredAddedLoad } from "../bodyWeight";
import { sessionMeetsLastSetPlan } from "../sets/lastSetPlan";
import { NEEDS_TARGET, progressedMax, setWeightAsMax } from "./updateMaxes";

/**
 * One lift's working sets as Finish workout sees them (#1580). Weights are in lbs, as logged.
 */
export interface FinishedLift {
  lift: string;
  /** The lift's resolved progression type. */
  type: ProgressionType;
  /** The reps its sets were planned to: the spec row's, else the top of its range. Null for none. */
  target: number | null;
  increment: number;
  /** The row's load percentage as a share of the max (#1526); 1 for none. */
  loadShare: number;
  /** The lift's training max, or null when it has none. */
  trainingMax: number | null;
  /** The day added the lift (#1578). */
  added: boolean;
  /**
   * For a bodyweight lift, the lifter's body weight that day (#1608). Its max and plan are the total
   * load, body weight plus added, while a set logs the added load alone. Absent for any other lift.
   */
  bodyWeight?: number;
  /**
   * Each set the plan has today, by number, at the weight it was planned at (the total load), with
   * its own rep target when the row gives each set one (#1819); without it the set's target is
   * {@link target}.
   */
  planned: readonly { setNum: number; weight: number; reps?: number }[];
  /**
   * The row's last-set plan (#1740). With the stage rule `all`, the target is reached only when the
   * plan's last set (its highest set number in `planned`) was logged with its planned stages done,
   * as `updateMaxes` reads it. Absent for none.
   */
  lastSet?: LastSetPlan;
  /**
   * The row's own increment (`spec.increment`), which {@link lastSet}'s drops round to, so the
   * stages its last set owes are the ones its plan could give it (#1741). The progression's
   * {@link increment} stands in only when the page had no row for the lift.
   */
  lastSetIncrement?: number;
  /**
   * Each set logged today, at the weight logged (the added load, for a bodyweight lift), with the
   * weight the plan offered it at when it was logged, in the same terms, if that is known (#1609),
   * and its style and later stages, if it was staged (#1740).
   */
  logged: readonly {
    setNum: number;
    weight: number;
    reps: number;
    plannedWeight?: number;
    setStyle?: SetStyle;
    stages?: readonly SetStage[];
  }[];
}

/** A training-max reset Finish workout offers for one changed lift (#1580). */
export interface MaxResetProposal {
  lift: string;
  currentMax: number;
  proposedMax: number;
  /** The heaviest weight logged today, which the proposal reads: the total load, for a bodyweight lift. */
  topWeight: number;
  /** Every set at the top weight reached the target. */
  targetHit: boolean;
  /**
   * For a bodyweight lift (#1608), the body weight `topWeight` includes and the added load logged
   * with it. Absent for any other lift.
   */
  bodyweight?: { bodyWeight: number; addedWeight: number };
}

const sameWeight = (a: number, b: number) => Math.abs(a - b) < 1e-6;

/** The weight a planned set logs at: its total load, or the added load the logger offers for a bodyweight lift. */
function loggedAs(lift: FinishedLift, plannedWeight: number): number {
  return lift.bodyWeight === undefined ? plannedWeight : offeredAddedLoad(plannedWeight, lift.bodyWeight);
}

/**
 * Whether the day changed the lift's working sets: it added the lift, logged a set the plan
 * doesn't have, or logged a planned set at another weight than it was offered at. A set with no
 * stored offer is compared with today's plan (#1609).
 */
function changedToday(lift: FinishedLift): boolean {
  if (lift.added) return true;
  return lift.logged.some((set) => {
    if (set.plannedWeight !== undefined) return !sameWeight(set.plannedWeight, set.weight);
    const plan = lift.planned.find((p) => p.setNum === set.setNum);
    return !plan || !sameWeight(loggedAs(lift, plan.weight), set.weight);
  });
}

/**
 * The training-max reset Finish workout offers for a lift whose working sets changed today
 * (#1580), or null for none. The heaviest weight logged decides. If every set at that weight
 * reached the target (and, under a stage rule of `all`, the plan's last set was logged with its
 * planned stages done, whatever its weight, #1740), the new max is the one `updateMaxes` would
 * progress to from that weight ({@link progressedMax}). Otherwise it is that weight read as a max,
 * as `updateMaxes` reads a set ({@link setWeightAsMax}). A bodyweight lift is read in total load: its body weight plus the
 * added load logged (#1608).
 *
 * Nothing is offered for a lift with no training max (#1246's dialog asks for one), one whose type
 * reads no rep target (`manual`, `percent_wave`, `rpe`) or that has none, one with nothing
 * logged, or one whose proposal is the max it has, where Yes and No would be the same answer and
 * the macrocycle's end reads its sets as usual. That also keeps an added lift, whose sets are held
 * as logged, from being asked again on a later visit once its max has followed them.
 */
export function proposeMaxReset(lift: FinishedLift): MaxResetProposal | null {
  const { trainingMax, target, bodyWeight } = lift;
  if (trainingMax === null || target === null || !NEEDS_TARGET.has(lift.type)) return null;
  if (lift.logged.length === 0 || !changedToday(lift)) return null;
  const topLogged = Math.max(...lift.logged.map((s) => s.weight));
  // Under a stage rule of `all`, the plan's last set (its highest set number, the row's `sets`) must
  // also have been logged with its planned stages done, whatever its weight (#1740), as
  // `updateMaxes` reads it.
  const lastPlanned = lift.planned.length > 0 ? Math.max(...lift.planned.map((p) => p.setNum)) : undefined;
  const targetHit =
    lift.logged
      .filter((s) => sameWeight(s.weight, topLogged))
      .every((s) => s.reps >= (lift.planned.find((p) => p.setNum === s.setNum)?.reps ?? target)) &&
    sessionMeetsLastSetPlan(lift.logged, lift.lastSet, lastPlanned, lift.lastSetIncrement ?? lift.increment);
  // A body weight entered in kg converts with float noise, which rounding for display drops.
  const topWeight = bodyWeight === undefined ? topLogged : roundToDisplay(topLogged + bodyWeight);
  const read = targetHit ? progressedMax : setWeightAsMax;
  const proposedMax = read(topWeight, lift.loadShare, lift.increment);
  if (proposedMax === trainingMax) return null;
  return {
    lift: lift.lift,
    currentMax: trainingMax,
    proposedMax,
    topWeight,
    targetHit,
    ...(bodyWeight !== undefined && { bodyweight: { bodyWeight, addedWeight: topLogged } }),
  };
}

/**
 * A complex's rounds as Finish workout sees them (#1594). Weights are in lbs, as logged.
 */
export interface FinishedComplex {
  /**
   * The complex's own training max (#1571), or null when it has none and plans from its lifts'
   * maxes by the weakest-link rule.
   */
  trainingMax: number | null;
  /** The row's load percentage as a share of the max (#1526); 1 for none, as on a complex added for the day. */
  loadShare: number;
  /** The row's increment, which a weight read through a load share floors to. */
  increment: number;
  /** The day added the complex (#1579). */
  added: boolean;
  /** The working weights the plan has today, one per working set or round. */
  planned: readonly number[];
  /** The weight of each set logged in the complex today. */
  logged: readonly number[];
}

/** A complex-max reset Finish workout offers (#1594). */
export interface ComplexMaxResetProposal {
  currentMax: number;
  proposedMax: number;
  /** The heaviest round logged today, which the proposal reads. */
  topWeight: number;
}

/**
 * The complex max Finish workout offers for a complex whose heaviest round today was at a weight its
 * plan doesn't have, or one the day added (#1594); null for none. The heaviest round decides, read as a max the
 * way the complex is planned: a row's working weights are its load share of the max
 * ({@link setWeightAsMax}), and a complex with no row is done at its max. Reps don't count: a
 * complex has no rep target or progression of its own.
 *
 * Nothing is offered for a complex with no max of its own, since Yes would replace its lifts'
 * maxes as what it plans from, nor for one with nothing logged, or whose proposal is the max it
 * has. So a complex added for the day and logged at its own max isn't asked about.
 */
export function proposeComplexMaxReset(complex: FinishedComplex): ComplexMaxResetProposal | null {
  const { trainingMax, logged } = complex;
  if (trainingMax === null || logged.length === 0) return null;
  const topWeight = Math.max(...logged);
  // Only the heaviest round is read, so only it decides whether the plan changed: lighter rounds
  // before it, such as a build-up, leave a heaviest round at a planned weight unchanged.
  if (!complex.added && complex.planned.some((p) => sameWeight(p, topWeight))) return null;
  const proposedMax = setWeightAsMax(topWeight, complex.loadShare, complex.increment);
  // The API stores only a positive max: rounds with an empty bar logged as 0 say nothing about one.
  if (!(proposedMax > 0) || sameWeight(proposedMax, trainingMax)) return null;
  return { currentMax: trainingMax, proposedMax, topWeight };
}
