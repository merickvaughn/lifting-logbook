import type { ProgressionType } from "@lifting-logbook/types";
import { roundToDisplay } from "../../utils/weightUnit";
import { offeredAddedLoad } from "../bodyWeight";
import { NEEDS_TARGET, setWeightAsMax } from "./updateMaxes";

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
  /** Each set the plan has today, by number, at the weight it was planned at (the total load). */
  planned: readonly { setNum: number; weight: number }[];
  /**
   * Each set logged today, at the weight logged (the added load, for a bodyweight lift), with the
   * weight the plan offered it at when it was logged, in the same terms, if that is known (#1609).
   */
  logged: readonly { setNum: number; weight: number; reps: number; plannedWeight?: number }[];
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
 * reached the target, the new max is that weight read as a max plus the increment. Otherwise it is
 * that weight read as a max. A weight is read as a max as `updateMaxes` reads a set
 * ({@link setWeightAsMax}). A bodyweight lift is read in total load: its body weight plus the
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
  const targetHit = lift.logged.filter((s) => sameWeight(s.weight, topLogged)).every((s) => s.reps >= target);
  // A body weight entered in kg converts with float noise, which rounding for display drops.
  const topWeight = bodyWeight === undefined ? topLogged : roundToDisplay(topLogged + bodyWeight);
  const asMax = setWeightAsMax(topWeight, lift.loadShare, lift.increment);
  const proposedMax = targetHit ? asMax + lift.increment : asMax;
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
