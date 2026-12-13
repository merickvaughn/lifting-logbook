import { BodyFatMethod, BodyMeasurementSide, BodyMeasurementUnit } from '@lifting-logbook/types';

/** One recorded value (#1865). `date` is UTC midnight of its day, as `BodyWeightEntry` carries it. */
export interface BodyMeasurementEntry {
  date: Date;
  kind: string;
  side: BodyMeasurementSide;
  value: number;
  unit: BodyMeasurementUnit;
  /** Body fat only, always set there (#2071); absent for every other kind. */
  method?: BodyFatMethod;
}

/** A weigh-in is the value of kind `weight` with no side (#1864): what the body-weight adapters and the export select. */
export const WEIGHT = { kind: 'weight', side: 'none' } as const;

/** A value to record on a date; the controller has checked it against the catalog. */
export type BodyMeasurementInput = Omit<BodyMeasurementEntry, 'date'>;

/** The stored method column: a body-fat value's method, `none` for every other kind (#2071). */
export const methodColumn = (method: BodyFatMethod | undefined): string => method ?? 'none';

/**
 * The lifter's body measurements, weight included, one value per date, kind and side, and for body
 * fat per method (#1865, #2071). The
 * range and delete arguments are bare `YYYY-MM-DD` strings, as for `IBodyWeightRepository`.
 */
export interface IBodyMeasurementRepository {
  /** Values in date order, then kind, then side; limited to `from`..`to` (inclusive) and `kind` when given, and
   * leaving out `excludeKind` when given. */
  /** `kinds` keeps only those kinds (#2071). */
  listMeasurements(filter?: {
    from?: string;
    to?: string;
    kind?: string;
    kinds?: readonly string[];
    excludeKind?: string;
  }): Promise<BodyMeasurementEntry[]>;

  /**
   * Records each value for `date`, replacing the one stored for its kind, side and method, all or none. The
   * date's other values are left alone, except that a limb holds one form: recording a side removes
   * its `none` value, and recording `none` removes its sides.
   */
  recordMeasurements(date: Date, values: readonly BodyMeasurementInput[]): Promise<void>;

  /** Removes one value; false when there was none. `method` is set for body fat only. */
  deleteMeasurement(date: string, kind: string, side: BodyMeasurementSide, method?: BodyFatMethod): Promise<boolean>;
}
