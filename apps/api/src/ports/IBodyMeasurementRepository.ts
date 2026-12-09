import { BodyMeasurementSide, BodyMeasurementUnit } from '@lifting-logbook/types';

/** One recorded value (#1865). `date` is UTC midnight of its day, as `BodyWeightEntry` carries it. */
export interface BodyMeasurementEntry {
  date: Date;
  kind: string;
  side: BodyMeasurementSide;
  value: number;
  unit: BodyMeasurementUnit;
}

/** A weigh-in is the value of kind `weight` with no side (#1864): what the body-weight adapters and the export select. */
export const WEIGHT = { kind: 'weight', side: 'none' } as const;

/** A value to record on a date; the controller has checked it against the catalog. */
export type BodyMeasurementInput = Omit<BodyMeasurementEntry, 'date'>;

/**
 * The lifter's body measurements, weight included, one value per date, kind and side (#1865). The
 * range and delete arguments are bare `YYYY-MM-DD` strings, as for `IBodyWeightRepository`.
 */
export interface IBodyMeasurementRepository {
  /** Values in date order, then kind, then side; limited to `from`..`to` (inclusive) and `kind` when given, and
   * leaving out `excludeKind` when given. */
  listMeasurements(filter?: { from?: string; to?: string; kind?: string; excludeKind?: string }): Promise<BodyMeasurementEntry[]>;

  /**
   * Records each value for `date`, replacing the one stored for its kind and side, all or none. The
   * date's other values are left alone, except that a limb holds one form: recording a side removes
   * its `none` value, and recording `none` removes its sides.
   */
  recordMeasurements(date: Date, values: readonly BodyMeasurementInput[]): Promise<void>;

  /** Removes one value; false when there was none. */
  deleteMeasurement(date: string, kind: string, side: BodyMeasurementSide): Promise<boolean>;
}
