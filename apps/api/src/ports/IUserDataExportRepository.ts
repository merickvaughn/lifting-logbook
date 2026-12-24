import {
  LiftRecordExportRow,
  ProgramSpecExportRow,
  StrengthGoalExportRow,
  TrainingMaxExportRow,
} from '@lifting-logbook/core/csv';

/** A stored row, without its user id, carried into `logbook.json` as it is. */
export type StoredRow = Record<string, unknown>;

/**
 * Every user-scoped table, for Download My Data (#947). Rows carry all their stored columns
 * except the user id. The CSV writers read the typed columns below; `logbook.json` writes the
 * whole row. Import batches are left out: they're internal undo state, not the user's data.
 */
export interface UserDataRows {
  liftRecords: LiftRecordExportRow[];
  trainingMaxes: (TrainingMaxExportRow & { program: string })[];
  strengthGoals: (StrengthGoalExportRow & { program: string })[];
  customPrograms: { id: string; name: string; specs: ProgramSpecExportRow[] }[];
  /** As stored: the movement profile is three columns, which `custom-lifts.csv` writes (#1531). */
  customLifts: (StoredRow & {
    id: string;
    name: string;
    classification: string;
    patterns: string[];
    jointActions: string[];
    complexity: string;
    isBodyweightComponent: boolean;
    /** Set on a deleted lift (#1137): kept so the export names its sets, left out of `custom-lifts.csv`. */
    archivedAt: Date | null;
  })[];
  /**
   * Barbell complex definitions (#1495, #1506): each a name and its components, where a custom
   * lift is its id, as `customLifts` holds it.
   */
  barbellComplexes: StoredRow[];
  /**
   * Saved supersets and circuits (#1742): each a name and its lifts, where a custom lift is its id,
   * as `customLifts` holds it.
   */
  savedGroups: StoredRow[];
  /**
   * Supersets and circuits for every workout on one program day (#1743): each a program, an offset
   * and its members, where a custom lift is its id. In `logbook.json` only; no CSV writes them.
   */
  programDayGroups: StoredRow[];
  /**
   * Dated diet and training phase stretches (#1562): each a setting, a phase, a start date and an
   * optional end date. In `logbook.json` only; no CSV writes them.
   */
  phaseStretches: StoredRow[];
  /**
   * Lifts the lifter might add to a program (#2853): each a lift (a custom lift by its id), an
   * optional program and day, and a note. In `logbook.json` only: no import reads them.
   */
  proposedAdditions: StoredRow[];
  /** Null until the user changes a setting. */
  userSettings: { activeProgram: string | null; equipment?: unknown } | null;
  /** Typed where the lift-record CSV reads each set's status (#1308). */
  macrocycles: (StoredRow & { program: string; macrocycleNum: number; status: string; statusChosen: boolean })[];
  macrocycleDashboards: StoredRow[];
  macrocycleScheduledWorkouts: StoredRow[];
  trainingMaxHistory: StoredRow[];
  bodyWeights: StoredRow[];
  /** Every body measurement except weight, which `bodyWeights` holds (#1865). */
  bodyMeasurements: StoredRow[];
  workoutDateOverrides: StoredRow[];
  workoutSkipOverrides: StoredRow[];
  workoutLiftOverrides: StoredRow[];
  /** Workouts the lifter ended (#2850). */
  workoutEndMarks: StoredRow[];
  liftMetadata: StoredRow[];
  /** The lifter's own spellings of lifts, for import (#1574). */
  liftAliases: StoredRow[];
  liftModifications: StoredRow[];
  /** Own maxes of modifications (#1153), across programs. */
  liftModificationMaxes: StoredRow[];
  /** "Don't ask again" answers on the missing-training-max prompts (#1270), across programs. */
  missingMaxDismissals: StoredRow[];
  focusBlocks: StoredRow[];
  focusDayStates: StoredRow[];
  /** The supplement stack and its change log (#1374). */
  supplementDayTypes: StoredRow[];
  supplementItems: StoredRow[];
  supplementDoses: StoredRow[];
  supplementMixParts: StoredRow[];
  supplementChanges: StoredRow[];
  /** The Google Sheet link (#1432): status, spreadsheetUrl, lastMirroredAt and createdAt, never a token. */
  googleSheetLinks: StoredRow[];
}

/**
 * Which sets a filtered export takes (#1308, decision 22). Every field narrows it; none means all
 * of them. `macrocycleNum` needs `program`, since numbers are per program. Dates are UTC midnights
 * and both ends are included.
 */
export interface LiftRecordExportFilter {
  program?: string;
  macrocycleNum?: number;
  /** Only these workouts of `macrocycleNum`, which a part of non-cycle workouts reads together. */
  workoutNums?: number[];
  from?: Date;
  to?: Date;
}

/** One workout's sets that a filter takes: all a split (#1341) needs to place them in a part. */
export interface LiftRecordGroup {
  program: string;
  macrocycleNum: number;
  workoutNum: number;
  rows: number;
  /** The workout's earliest date. */
  first: Date;
}

export interface IUserDataExportRepository {
  /** Reads every table for this user, across all programs. */
  readAll(): Promise<UserDataRows>;

  /**
   * This user's sets that `filter` takes, in `readAll`'s order. `slice` keeps `take` of them after
   * `skip`, so a part reads only its own rows (#1341).
   */
  readLiftRecords(filter: LiftRecordExportFilter, slice?: { skip: number; take: number }): Promise<LiftRecordExportRow[]>;

  /** Counts, not rows: how many sets `filter` takes in each workout, and when each starts. */
  readLiftRecordGroups(filter: LiftRecordExportFilter): Promise<LiftRecordGroup[]>;
}
