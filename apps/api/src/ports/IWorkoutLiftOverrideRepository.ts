import type { LiftOverride } from '@lifting-logbook/core';

// A domain model (packages/core), shared with applyLiftOverrides; re-exported so
// adapters and mappers keep importing it from their port.
export type { LiftOverride };

/**
 * The actions whose override, for the same lift, saving one with `action`
 * replaces. A lift keeps one override of each kind: whether the workout has it
 * (`add` or `remove`), and what its slot holds now (`replace`). So replacing an
 * added lift keeps the add that put it in the workout, and the replace has a
 * lift to swap; overwriting the add left neither lift planned (#1026).
 */
export function sameKindActions(action: LiftOverride['action']): LiftOverride['action'][] {
  if (action === 'replace') return ['replace'];
  // The lifter's answer to a duplicate is one answer: the later one stands (#1109).
  if (action === 'combine' || action === 'keep') return ['combine', 'keep'];
  return ['add', 'remove'];
}

/**
 * Whether saving `incoming` replaces `existing`, a row of the same lift: same kind
 * ({@link sameKindActions}), except that an add of a later occurrence replaces only the add
 * of that occurrence, so the lift's first add stays (#1109).
 */
export function supersedes(incoming: LiftOverride, existing: LiftOverride): boolean {
  if (!sameKindActions(incoming.action).includes(existing.action)) return false;
  if (incoming.action === 'add' && (incoming.occurrence ?? 0) > 0) {
    return existing.action === 'add' && (existing.occurrence ?? 0) === incoming.occurrence;
  }
  return true;
}

export interface IWorkoutLiftOverrideRepository {
  /**
   * The workout's overrides in the order each was last written: saving an
   * override again moves it to the end. `applyLiftOverrides` depends on it: a
   * chain of swaps, or a swap made again after being undone, only resolves when
   * applied in that sequence. Saving an override replaces the lift's override of
   * the same kind (see {@link sameKindActions}).
   */
  getOverrides(
    program: string,
    macrocycleNum: number,
    workoutNum: number,
  ): Promise<LiftOverride[]>;

  /**
   * Every workout's overrides in a macrocycle, keyed by `workoutNum`, each list in the
   * order {@link getOverrides} returns. Workouts without overrides are absent.
   */
  getOverridesForMacrocycle(
    program: string,
    macrocycleNum: number,
  ): Promise<Map<number, LiftOverride[]>>;

  /** Saves `override`, replacing the lift's override of the same kind if it has one. */
  upsertOverride(
    program: string,
    macrocycleNum: number,
    workoutNum: number,
    override: LiftOverride,
  ): Promise<void>;

  /** Deletes every override of `lift`, of either kind. */
  deleteOverride(
    program: string,
    macrocycleNum: number,
    workoutNum: number,
    lift: string,
  ): Promise<void>;
}
