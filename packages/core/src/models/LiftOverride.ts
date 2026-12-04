import type { LiftOverrideAction } from '@lifting-logbook/types';

/**
 * One Manage Lifts override on a single workout: `add` a lift, `remove` one, or
 * `replace` one with `replacedBy`; `combine` or `keep` answers the advisory for a lift the
 * workout lists twice without the program planning it (#1109). Overrides stand in for the workout row the
 * schema does not store (docs/domain-model.md §3). What they mean — for the plan
 * and for the logged sets alike — is defined once, by `applyLiftOverrides`.
 */
export interface LiftOverride {
  lift: string;
  action: LiftOverrideAction;
  replacedBy?: string;
  /**
   * Which add of `lift` this is, from 0, present only above 0 (#1109): a lift added again, after
   * a replace of the first add, is a second occurrence and must not overwrite the first.
   */
  occurrence?: number;
}
