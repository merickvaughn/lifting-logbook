import { BodyWeightEntry } from '@lifting-logbook/types';

/**
 * The lifter's weigh-ins, at most one per date (#1627). A recorded entry's `date` is the UTC
 * midnight of its day, as `BodyWeightEntry` carries it; the range and delete arguments are bare
 * `YYYY-MM-DD` strings.
 */
export interface IBodyWeightRepository {
  /** Records the weigh-in for `entry.date`, replacing any the lifter already has for that date. */
  recordBodyWeight(entry: BodyWeightEntry): Promise<void>;

  /** Records each entry as {@link recordBodyWeight} does, all or none (#1630). */
  recordBodyWeights(entries: readonly BodyWeightEntry[]): Promise<void>;

  /** Weigh-ins in date order, limited to `from`..`to` (inclusive) when given. */
  listBodyWeights(range?: { from?: string; to?: string }): Promise<BodyWeightEntry[]>;

  /** The weigh-in with the latest date, on or before `onOrBefore` when given, or null if there are none. */
  getLatestBodyWeight(onOrBefore?: string): Promise<BodyWeightEntry | null>;

  /** Deletes the weigh-in for `date`; returns false when there was none. */
  deleteBodyWeight(date: string): Promise<boolean>;
}
