import type { LiftOverride } from '@lifting-logbook/core';

// A domain model (packages/core), shared with applyLiftOverrides; re-exported so
// adapters and mappers keep importing it from their port.
export type { LiftOverride };

/**
 * The actions whose override, for the same lift and occurrence, saving one with `action`
 * replaces. A lift occurrence keeps one override of each kind: whether the workout has it
 * (`add` or `remove`), and what its slot holds now (`replace`). So replacing an
 * added lift keeps the add that put it in the workout, and the replace has a
 * lift to swap; overwriting the add left neither lift planned (#1026). An override of one
 * occurrence leaves another occurrence's alone (#1637).
 */
export function sameKindActions(action: LiftOverride['action']): LiftOverride['action'][] {
  if (action === 'replace') return ['replace'];
  // The lifter's answer to a duplicate is one answer: the later one stands (#1109).
  if (action === 'combine' || action === 'keep') return ['combine', 'keep'];
  // A workout's opt-out of a program-day group (#1743) is one row per group.
  if (action === 'ungroup') return ['ungroup'];
  return ['add', 'remove'];
}

/**
 * Whether `override` is an add of a later occurrence (#1109): a new row, at an occurrence no stored
 * row names or at a removed one it restores (`nextAddOccurrence`), that replaces at most that
 * occurrence's remove, and that conflicts with a stored add of the same occurrence instead of
 * overwriting it. Both adapters decide both from this.
 */
export function isLaterOccurrenceAdd(override: LiftOverride): boolean {
  return override.action === 'add' && (override.occurrence ?? 0) > 0;
}

/**
 * The actions of the lift's stored overrides, of the same occurrence, that saving `override`
 * replaces: its {@link sameKindActions}, except that an add of a later occurrence
 * ({@link isLaterOccurrenceAdd}) replaces only a `remove` of that occurrence, which it restores, and
 * conflicts with a stored add of it instead. Both adapters derive their delete from this, so they
 * can't disagree.
 */
export function supersededActions(override: LiftOverride): LiftOverride['action'][] {
  if (isLaterOccurrenceAdd(override)) return ['remove'];
  return sameKindActions(override.action);
}

export interface IWorkoutLiftOverrideRepository {
  /**
   * The workout's overrides in the order each was last written: saving an
   * override again moves it to the end. `applyLiftOverrides` depends on it: a
   * chain of swaps, or a swap made again after being undone, only resolves when
   * applied in that sequence. Saving an override replaces the same lift occurrence's overrides
   * of {@link supersededActions}.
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

  /**
   * Saves `override`, replacing the lift's overrides of {@link supersededActions} at the same
   * occurrence. Throws
   * `LiftOverrideConflictError` (ports/errors) when an add of a later occurrence finds that occurrence
   * already stored: two adds raced for the same number, and the second must not overwrite the first.
   */
  upsertOverride(
    program: string,
    macrocycleNum: number,
    workoutNum: number,
    override: LiftOverride,
  ): Promise<void>;

  /**
   * Holds the user's override write lock, for all their workouts, until the request's transaction
   * ends (#1637), so that reading the overrides, numbering the new one from them
   * (`nextAddOccurrence`, `nextReplaceOccurrence`) and saving it can't interleave with another
   * request's: two swaps racing to one lift would otherwise store the same occurrence. Every
   * override write takes it, before {@link getOverrides}. Without a request transaction (the
   * in-memory adapter, a system-db repository) there is no lock, and that race is accepted.
   */
  lockOverrides(): Promise<void>;

  /**
   * Deletes the `remove` of `lift`'s occurrence `occurrence`, which brings that occurrence back as
   * it was before (#1637): adding a removed lift back restores it this way (`restoredOccurrence`).
   */
  restoreOccurrence(
    program: string,
    macrocycleNum: number,
    workoutNum: number,
    lift: string,
    occurrence: number,
  ): Promise<void>;

  /**
   * Deletes each of `rows`, matched by lift, action and occurrence: removing an added lift with no
   * logged sets deletes the rows that put it in the workout (`addedLiftRows`, #1788).
   */
  dropOverrides(
    program: string,
    macrocycleNum: number,
    workoutNum: number,
    rows: readonly LiftOverride[],
  ): Promise<void>;

  /**
   * Deletes every override of each of `workoutNums`, in one write: a shortened macrocycle's cleared
   * workouts, and the days its logged workouts move onto (#2802).
   */
  deleteOverridesForWorkouts(program: string, macrocycleNum: number, workoutNums: readonly number[]): Promise<void>;

  /**
   * Deletes the overrides of one occurrence of `lift`, of every kind; another occurrence's stay
   * (#1778). A lift-level row (`combine`, `keep`, `ungroup`) is stored at occurrence 0.
   */
  deleteOverride(
    program: string,
    macrocycleNum: number,
    workoutNum: number,
    lift: string,
    occurrence: number,
  ): Promise<void>;
}
