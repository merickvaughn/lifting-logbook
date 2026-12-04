import type { ProgressionType } from "@lifting-logbook/types";
import { setWeightAsMax } from "./updateMaxes";

/**
 * One lift's working sets as Finish workout sees them (#1580). Weights are as logged: in lbs, and
 * for a bodyweight lift the added load.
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
  /** Each set the plan has today, by number, at the weight it was planned at. */
  planned: readonly { setNum: number; weight: number }[];
  /** Each set logged today. */
  logged: readonly { setNum: number; weight: number; reps: number }[];
}

/** A training-max reset Finish workout offers for one changed lift (#1580). */
export interface MaxResetProposal {
  lift: string;
  currentMax: number;
  proposedMax: number;
  /** The heaviest weight logged today, which the proposal reads. */
  topWeight: number;
  /** Every set at the top weight reached the target. */
  targetHit: boolean;
}

/** The types whose sets are read against a rep target, as `updateMaxes` reads them. */
const READS_A_TARGET: ReadonlySet<ProgressionType> = new Set(["linear", "double", "amrap_gated"]);

const sameWeight = (a: number, b: number) => Math.abs(a - b) < 1e-6;

/**
 * Whether the day changed the lift's working sets: it added the lift, logged a set the plan
 * doesn't have, or logged a planned set at another weight.
 */
function changedToday(lift: FinishedLift): boolean {
  if (lift.added) return true;
  return lift.logged.some((set) => {
    const plan = lift.planned.find((p) => p.setNum === set.setNum);
    return !plan || !sameWeight(plan.weight, set.weight);
  });
}

/**
 * The training-max resets Finish workout offers (#1580), one per lift whose working sets changed
 * today, in the order given. The heaviest weight logged decides. If every set at that weight
 * reached the target, the new max is that weight read as a max plus the increment. Otherwise it is
 * that weight read as a max. A weight is read as a max as `updateMaxes` reads a set
 * ({@link setWeightAsMax}).
 *
 * A lift is left out when it has no training max (#1246's dialog asks for one), when its type
 * reads no rep target (`manual`, `percent_wave`, `rpe`) or it has none, or when nothing was logged.
 */
export function proposeMaxResets(lifts: readonly FinishedLift[]): MaxResetProposal[] {
  return lifts.flatMap((lift) => {
    const { trainingMax, target } = lift;
    if (trainingMax === null || target === null || !READS_A_TARGET.has(lift.type)) return [];
    if (lift.logged.length === 0 || !changedToday(lift)) return [];
    const topWeight = Math.max(...lift.logged.map((s) => s.weight));
    const targetHit = lift.logged.filter((s) => sameWeight(s.weight, topWeight)).every((s) => s.reps >= target);
    const asMax = setWeightAsMax(topWeight, lift.loadShare, lift.increment);
    return [
      {
        lift: lift.lift,
        currentMax: trainingMax,
        proposedMax: targetHit ? asMax + lift.increment : asMax,
        topWeight,
        targetHit,
      },
    ];
  });
}
