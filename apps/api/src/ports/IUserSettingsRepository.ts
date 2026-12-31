import {
  BodyFatFormula,
  LengthUnit,
  EquipmentItem,
  LiftProgressionType,
  MaintenanceRange,
  UserSettingsResponse,
  UserWorkoutSchedule,
  WeightUnit,
} from '@lifting-logbook/types';

/** The default progression as written: an omitted increment or range end is stored as null. */
export interface DefaultProgressionPatch {
  type: LiftProgressionType;
  increment?: number | null;
  repsLow?: number | null;
  repsHigh?: number | null;
}

export interface UpsertSettingsPatch {
  // It's switched by POST /programs/:program/switch, and UpdateSettingsDto rejects `null`, so
  // the settings route can't clear it. Only an import's undo passes `null`, putting back a user
  // who had no active program before the import continued a run (#1180).
  activeProgram?: string | null;
  // Explicit `null` clears the schedule; `undefined` leaves it unchanged.
  workoutSchedule?: UserWorkoutSchedule | null;
  // Explicit `null` clears the override (falls back to the 1.25 app default);
  // `undefined` leaves it unchanged.
  defaultWeightIncrement?: number | null;
  // Explicit `null` clears the preference (falls back to 'lbs'); `undefined`
  // leaves it unchanged.
  unit?: WeightUnit | null;
  // Explicit `null` clears the choice, so the length unit follows `unit` again (#1865);
  // `undefined` leaves it unchanged.
  lengthUnit?: LengthUnit | null;
  // Replaces the whole default progression (#1210); explicit `null` clears it so each lift's
  // catalog default applies; `undefined` leaves it unchanged.
  defaultProgression?: DefaultProgressionPatch | null;
  // Which formula the calculated body-fat methods use (#2071); explicit `null` clears it, which
  // leaves them unavailable; `undefined` leaves it unchanged.
  bodyFatFormula?: BodyFatFormula | null;
  // Where mid-thigh is measured, in cm (#2272); explicit `null` clears it so the default applies.
  midThighDistanceCm?: number | null;
  // Days ahead the Focus page suggests a phase's focus block (#2478); explicit `null` clears it so 14 applies.
  phaseSuggestionDays?: number | null;
  // The compliance goal, a whole percent (#3339); explicit `null` clears it so 90 applies.
  complianceGoal?: number | null;
}

/**
 * The lifter's age and Physique settings as stored (#2275). Health data: kept off
 * `UserSettingsResponse`, which most pages read, and never logged.
 */
export interface StoredPhysique {
  age: number | null;
  /** `YYYY-MM-DD`; null exactly when `age` is. */
  ageSetOn: string | null;
  /** As stored: the caller reads it with core's `storedPhysiqueSettings`. Null when never saved. */
  settings: unknown;
  /** The maintenance body-weight range as entered (#2874); null when never set or cleared. */
  maintenanceRange: MaintenanceRange | null;
}

/** `undefined` leaves a field unchanged; `age` and `ageSetOn` are written together. */
export interface PhysiquePatch {
  age?: { age: number; setOn: string } | null;
  /** Already checked by core's `parsePhysiqueSettings`; `null` clears it, so every default applies. */
  settings?: object | null;
  /** Already checked by core's `findMaintenanceRangeProblem`; `null` clears it (#2874). */
  maintenanceRange?: MaintenanceRange | null;
}

export interface IUserSettingsRepository {
  getSettings(): Promise<UserSettingsResponse>;
  upsertSettings(patch: UpsertSettingsPatch): Promise<UserSettingsResponse>;
  /**
   * The rest timer's settings as last saved (#962), or null if never saved. Stored as JSON and
   * returned as read: the caller normalizes it with core's `normalizeTimerSettings`.
   */
  getTimerSettings(): Promise<unknown>;
  /** Replaces the rest timer's settings; the caller has already normalized them. */
  setTimerSettings(settings: object): Promise<void>;
  /** The lifter's age and Physique settings (#2275); all null before any is saved. */
  getPhysique(): Promise<StoredPhysique>;
  /** {@link getSettings} and {@link getPhysique} in one read of the row, for a route that needs both. */
  getSettingsWithPhysique(): Promise<{ settings: UserSettingsResponse; physique: StoredPhysique }>;
  updatePhysique(patch: PhysiquePatch): Promise<StoredPhysique>;
  /** The equipment the lifter has (#2287), in checklist order; null when no list is saved. */
  getEquipment(): Promise<EquipmentItem[] | null>;
  /** Replaces the list; null clears it. The caller has already checked the items. */
  setEquipment(equipment: readonly EquipmentItem[] | null): Promise<void>;
}
