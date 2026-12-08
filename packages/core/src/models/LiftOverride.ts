import type { LiftOverrideAction } from '@lifting-logbook/types';

/**
 * One Manage Lifts override on a single workout: `add` a lift, `remove` one, or
 * `replace` one with `replacedBy`; `combine` or `keep` answers the advisory for a lift the
 * workout lists twice without the program planning it (#1109). Overrides stand in for the workout row the
 * schema does not store (docs/domain-model.md §3). What they mean — for the plan
 * and for the logged sets alike — is defined once, by `applyLiftOverrides`. One exception:
 * `combine` changes how the workout lists the logged sets (`toWorkoutResponse` folds every
 * occurrence's sets into the first), not which sets progress a max; progression still reads
 * only a lift's first stored occurrence (#1027), since a later occurrence's set 1 would read as a
 * second set 1 of the first.
 */
export interface LiftOverride {
  lift: string;
  action: LiftOverrideAction;
  replacedBy?: string;
  /**
   * Which occurrence of `lift` the override stands for, from 0, present only above 0: an `add`
   * appends the lift unless an entry of the workout already is that occurrence (`applyLiftOverrides`), and a
   * lift added again is a new row rather than an overwrite of the first add (#1109); a `replace`
   * or `remove` acts on that occurrence only (#1637). `combine` and `keep` are always 0.
   */
  occurrence?: number;
  /**
   * For a `replace`: which occurrence of `replacedBy` the swapped slot became, chosen when the swap
   * was saved (`nextReplaceOccurrence`), 0 included. Stored rather than worked out by replaying the
   * rows, since saving an override deletes rows that replay would have counted, and the numbers
   * would shift under the rows that name them (#1637). Absent on a replace stored before it, which
   * `applyLiftOverrides` numbers by replay.
   */
  replacedByOccurrence?: number;
}
