import { GroupTiming, LastSetPlan, LiftName, LiftProgressionType, WarmUpBasis, WeekNumber, WeekType } from '@lifting-logbook/types';
import type { LastSetField } from '../constants/schema';

// RptProgramSpec interface for RPT program specification objects
export interface LiftingProgramSpec {
  week: WeekNumber;
  offset: number;
  lift: LiftName;
  increment: number;
  order: number;
  sets: number;
  reps: number;
  amrap: string | boolean;
  /**
   * The row's warm-up as text (#2697): blank for none, a ramp name (`Medium`), or sets
   * (`40x5, 50x4, 60x3`); a row stored before #2697 may hold fractions (`0.4,0.5,0.6`). Read it
   * with `readWarmUp`.
   */
  warmUpPct: string;
  /**
   * Why a spec file's `Warm-Up %` cell isn't a warm-up (#2697), set by the parser so the validator
   * can report it against the row, as `groupTimingProblem` is. Never stored.
   */
  warmUpProblem?: string;
  /**
   * What the row's warm-up percentages are of (#2697), the same on every row of a program. Absent
   * or null is the top set. From a spec file, absent is a file without a `Warm-Up Of` column, which
   * an import reads as "keep the stored value".
   */
  warmUpBasis?: WarmUpBasis | null;
  /** A spec file's `Warm-Up Of` cell that isn't a basis (#2697), kept for the validator. Never stored. */
  warmUpBasisProblem?: string;
  wtDecrementPct: number;
  /**
   * The raw `Weight %` list (`1,.95,.9`) of a spec that has that column instead of
   * `WT Decrement %`. Kept so the validator can name the field when the list's steps
   * aren't even and `wtDecrementPct` is therefore NaN.
   */
  weightPct?: string;
  activation: string;
  weekType?: WeekType;
  /**
   * The row's progression override (#1210). Inside a program it wins over the lift's own
   * value (`resolveProgression`); absent means the lift's value applies.
   */
  progression?: LiftProgressionType;
  /** The bottom of the row's rep range; `reps` is the target and the top of the range. */
  repsLow?: number;
  /**
   * The share of the lift's max the row plans from, as a fraction (`0.85`), for a row that runs
   * lighter than the max (#1526): a volume slot, or a complex. Absent or null means 100%. From a
   * spec file, null is a blank `Load %` cell and absent is a file without the column, which an
   * import reads as "keep the stored value".
   */
  loadPct?: number | null;
  /**
   * True for a row whose logged sets don't move the lift's max (#1527): a volume slot beside the
   * lift's main slot, whose set 1 would otherwise propose a lower max every run. Absent, null or
   * false moves it. From a spec file, null is a blank `Holds Max?` cell and absent is a file
   * without the column, which an import reads as "keep the stored value".
   */
  holdsMax?: boolean | null;
  /**
   * The row's group on its day, one letter from `A` to `Z` (#1739). Rows of one day (the same
   * `week` and `offset`) with the same letter are done together, in row order: two make a
   * superset, three or more a circuit. Absent or null is no group. From a spec file, null is a
   * blank `Group` cell and absent is a file without the column, which an import reads as "keep
   * the stored value".
   */
  group?: string | null;
  /**
   * How the row's group is timed (#2064): a cap or a round every interval. Every row of a group
   * carries the same value, and a row in no group has none. Absent or null is an untimed group.
   * From a spec file, null is a blank `Group Timing` cell and absent is a file without the column,
   * which an import reads as "keep the stored value" (for a row still in a group).
   */
  groupTiming?: GroupTiming | null;
  /**
   * Why a spec file's `Group Timing` cell isn't a timing (#2064), set by the parser in place of
   * `groupTiming` so the validator can report it against the row, as `lastSetProblem` is. Never
   * stored.
   */
  groupTimingProblem?: string;
  /**
   * The row's plan for its last working set (#1740): a drop or rest-pause set, and how its
   * stages move the max. Absent or null is none. From a spec file, null is a row whose six
   * last-set cells are blank and absent is a file without a `Last Set` column, which an import
   * reads as "keep the stored value".
   */
  lastSet?: LastSetPlan | null;
  /**
   * Why a spec file's last-set cells don't make a plan (#1740), set by the parser in place of
   * `lastSet` so the validator can report it against the row, as `weightPct` is kept. Never stored.
   */
  lastSetProblem?: { field: LastSetField; message: string };
  /**
   * True for a row whose working sets climb (#1819): the same weights as a descending row, done
   * lightest first, so its top set (the row's load) is its last. Absent, null or false descends
   * from set 1. From a spec file, null is a blank `Ascending?` cell and absent is a file without
   * the column, which an import reads as "keep the stored value".
   */
  ascending?: boolean | null;
  /**
   * The rep target of each working set, in the order they're done (#1819), for a row whose sets
   * don't share one target (5/3/1's 5, 3 and 1+). One per set; it replaces `reps` set by set.
   * Absent or null is `reps` on every set. From a spec file, null is a blank `Set Reps` cell and
   * absent is a file without the column, which an import reads as "keep the stored value".
   */
  setReps?: number[] | null;
  /**
   * Ids of the lift modifications this slot starts with on (#1155). Absent means none. They
   * belong to the slot's lift, so a Manage Lifts `replace` doesn't carry them over. From a spec
   * file (#1539), [] is a blank `Modifications` cell and absent is a file without the column,
   * which an import reads as "keep the stored value".
   */
  modifications?: string[];
  /**
   * The custom program's macrocycle length in weeks (#1552), copied onto every row when the spec
   * is read. It belongs to the program, not the row: a spec file never carries it and no write
   * stores it per row. Riding on the rows lets every `programLengthWeeks(program, spec)` reader
   * get it. Absent runs one block.
   */
  lengthWeeks?: number;
  /**
   * The length in weeks the lifter chose for one macrocycle of the program (#2675), copied onto
   * every row when that macrocycle's spec is read (`withMacrocycleLength`). It belongs to the
   * macrocycle, not the program or the row, and outranks both the built-in registry and the
   * custom program's `lengthWeeks`. Absent runs the program's own length.
   */
  macrocycleLengthWeeks?: number;
}
