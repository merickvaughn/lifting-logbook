/**
 * Compile-time contract tests for port interfaces.
 *
 * Each test assigns a mock object literal directly to the interface type.
 * If the mock is missing a required method or uses an incompatible signature,
 * the TypeScript compiler will error here — no runtime needed.
 */
import { MacrocycleDashboard, LiftRecord, LiftingProgramSpec, TrainingMax, TrainingMaxHistoryEntry } from '@lifting-logbook/core';
import type { BodyWeightEntry } from '@lifting-logbook/types';
import { DEFAULT_FOCUS_BUDGET } from '@lifting-logbook/types/values';
import { AuthUser, IAuthProvider } from './auth';
import { IBarbellComplexRepository } from './IBarbellComplexRepository';
import { BodyMeasurementEntry, IBodyMeasurementRepository } from './IBodyMeasurementRepository';
import { IBodyWeightRepository } from './IBodyWeightRepository';
import { IRepositoryFactory, RepositoryBundle } from './factory';
import { ICustomLiftRepository } from './ICustomLiftRepository';
import { ICustomProgramRepository } from './ICustomProgramRepository';
import { IFocusRepository } from './IFocusRepository';
import { IMacrocycleDashboardRepository } from './IMacrocycleDashboardRepository';
import { IMacrocycleRepository } from './IMacrocycleRepository';
import { IMacrocycleScheduledWorkoutRepository } from './IMacrocycleScheduledWorkoutRepository';
import { ILiftingProgramSpecRepository } from './ILiftingProgramSpecRepository';
import { ILiftModificationRepository } from './ILiftModificationRepository';
import { ILiftRecordRepository } from './ILiftRecordRepository';
import { IProgramPhilosophyRepository } from './IProgramPhilosophyRepository';
import { IProgramDayGroupRepository } from './IProgramDayGroupRepository';
import { IProposedAdditionRepository } from './IProposedAdditionRepository';
import { ISavedGroupRepository } from './ISavedGroupRepository';
import { IPhaseStretchRepository } from './IPhaseStretchRepository';
import { ITrainingMaxRepository } from './ITrainingMaxRepository';
import { ITrainingMaxHistoryRepository } from './ITrainingMaxHistoryRepository';
import { ILiftAliasRepository } from './ILiftAliasRepository';
import { ILiftMetadataRepository } from './ILiftMetadataRepository';
import { IStrengthGoalRepository } from './IStrengthGoalRepository';
import { IUserSettingsRepository } from './IUserSettingsRepository';
import { IWorkoutDateOverrideRepository } from './IWorkoutDateOverrideRepository';
import { IWorkoutLiftOverrideRepository } from './IWorkoutLiftOverrideRepository';
import { IWorkoutRepository } from './IWorkoutRepository';
import { IWorkoutSkipOverrideRepository, WorkoutSkip } from './IWorkoutSkipOverrideRepository';
import { IWorkoutEndMarkRepository } from './IWorkoutEndMarkRepository';
import { IImportBatchRepository } from './IImportBatchRepository';

// ---------------------------------------------------------------------------
// IAuthProvider
// ---------------------------------------------------------------------------

const _authProvider: IAuthProvider = {
  verifyToken: (): Promise<AuthUser> =>
    Promise.resolve({ id: '1', email: 'test@example.com', provider: 'clerk' }),
};

// ---------------------------------------------------------------------------
// IMacrocycleDashboardRepository
// ---------------------------------------------------------------------------

const _macrocycleDashboardRepo: IMacrocycleDashboardRepository = {
  getMacrocycleDashboard: (): Promise<MacrocycleDashboard> =>
    Promise.resolve({} as MacrocycleDashboard),
  saveMacrocycleDashboard: (): Promise<void> =>
    Promise.resolve(),
  deleteMacrocycleDashboard: (): Promise<boolean> =>
    Promise.resolve(true),
};

// ---------------------------------------------------------------------------
// ILiftingProgramSpecRepository
// ---------------------------------------------------------------------------

const _programSpecRepo: ILiftingProgramSpecRepository = {
  getProgramSpec: (): Promise<LiftingProgramSpec[]> =>
    Promise.resolve([]),
  saveProgramSpec: () =>
    Promise.resolve({ created: 0, updated: 0, skipped: 0 }),
  assertWritable: (): Promise<void> =>
    Promise.resolve(),
  deleteSpecRows: (): Promise<void> =>
    Promise.resolve(),
};

// ---------------------------------------------------------------------------
// ILiftRecordRepository
// ---------------------------------------------------------------------------

const _liftRecordRepo: ILiftRecordRepository = {
  getLiftRecords: (): Promise<LiftRecord[]> =>
    Promise.resolve([]),
  getLoggedWorkoutNums: (): Promise<Set<number>> =>
    Promise.resolve(new Set()),
  getLoggedSetCounts: () => Promise.resolve([]),
  countLiftRecords: () => Promise.resolve(0),
  getLastSessions: (): Promise<Map<string, LiftRecord[]>> =>
    Promise.resolve(new Map()),
  getMacrocycleDateRanges: () => Promise.resolve(new Map()),
  getRecordsForLifts: (): Promise<LiftRecord[]> =>
    Promise.resolve([]),
  getNotedSets: () => Promise.resolve([]),
  getLoggedLifts: (): Promise<string[]> =>
    Promise.resolve([]),
  getAllLiftRecords: (): Promise<LiftRecord[]> =>
    Promise.resolve([]),
  getRecordedPrograms: (): Promise<string[]> =>
    Promise.resolve([]),
  getProgramRecordsForLifts: (): Promise<LiftRecord[]> =>
    Promise.resolve([]),
  appendLiftRecords: (): Promise<number> =>
    Promise.resolve(0),
  findStoredSets: (): Promise<LiftRecord[]> =>
    Promise.resolve([]),
  updateLiftRecord: (): Promise<LiftRecord | null> =>
    Promise.resolve(null),
  deleteLiftRecordsByNaturalKeys: (): Promise<number> =>
    Promise.resolve(0),
  moveWorkoutSets: (): Promise<number> =>
    Promise.resolve(0),
  renumberWorkoutSets: (): Promise<number> =>
    Promise.resolve(0),
};

// ---------------------------------------------------------------------------
// IBodyMeasurementRepository
// ---------------------------------------------------------------------------

const _bodyMeasurementRepo: IBodyMeasurementRepository = {
  listMeasurements: (): Promise<BodyMeasurementEntry[]> => Promise.resolve([]),
  recordMeasurements: (): Promise<void> => Promise.resolve(),
  deleteMeasurement: (): Promise<boolean> => Promise.resolve(false),
};

// ---------------------------------------------------------------------------
// IBodyWeightRepository
// ---------------------------------------------------------------------------

const _bodyWeightRepo: IBodyWeightRepository = {
  recordBodyWeight: (): Promise<void> =>
    Promise.resolve(),
  recordBodyWeights: (): Promise<void> =>
    Promise.resolve(),
  listBodyWeights: (): Promise<BodyWeightEntry[]> =>
    Promise.resolve([]),
  getLatestBodyWeight: (): Promise<BodyWeightEntry | null> =>
    Promise.resolve(null),
  deleteBodyWeight: (): Promise<boolean> =>
    Promise.resolve(false),
};

// ---------------------------------------------------------------------------
// ITrainingMaxRepository
// ---------------------------------------------------------------------------

const _trainingMaxRepo: ITrainingMaxRepository = {
  getTrainingMaxes: (): Promise<TrainingMax[]> =>
    Promise.resolve([]),
  getAllTrainingMaxes: () => Promise.resolve([]),
  saveTrainingMaxes: (): Promise<void> =>
    Promise.resolve(),
  importTrainingMaxes: () =>
    Promise.resolve({ created: 0, updated: 0, skipped: 0 }),
  deleteTrainingMaxes: (): Promise<void> =>
    Promise.resolve(),
  deleteAllTrainingMaxes: (): Promise<void> =>
    Promise.resolve(),
  getMissingMaxDismissals: (): Promise<string[]> => Promise.resolve([]),
  dismissMissingMax: (): Promise<void> => Promise.resolve(),
  undismissMissingMax: (): Promise<void> => Promise.resolve(),
};

// ---------------------------------------------------------------------------
// ITrainingMaxHistoryRepository
// ---------------------------------------------------------------------------

const _trainingMaxHistoryRepo: ITrainingMaxHistoryRepository = {
  getHistory: (): Promise<TrainingMaxHistoryEntry[]> => Promise.resolve([]),
  appendHistoryEntries: (): Promise<void> => Promise.resolve(),
  updateHistoryEntry: (): Promise<TrainingMaxHistoryEntry> =>
    Promise.resolve({ id: '', lift: '', weight: 0, reps: 1, date: new Date(), isPR: false, source: 'program', goalMet: false }),
  deleteAllHistory: (): Promise<void> => Promise.resolve(),
};

// IWorkoutRepository
// ---------------------------------------------------------------------------

const _workoutRepo: IWorkoutRepository = {
  getWorkout: (): Promise<LiftRecord[]> =>
    Promise.resolve([]),
  saveWorkout: (): Promise<void> =>
    Promise.resolve(),
};

// ---------------------------------------------------------------------------
// IRepositoryFactory
// ---------------------------------------------------------------------------

const _programPhilosophyRepo: IProgramPhilosophyRepository = {
  getProgramPhilosophy: () => Promise.resolve(null),
  listPrograms: () => Promise.resolve([]),
};

const _workoutDateOverrideRepo: IWorkoutDateOverrideRepository = {
  getOverride: () => Promise.resolve(null),
  getOverridesForMacrocycle: () => Promise.resolve(new Map()),
  upsertOverride: () => Promise.resolve(),
  deleteOverrides: () => Promise.resolve(),
};

const _liftAliasRepo: ILiftAliasRepository = {
  list: () => Promise.resolve([]),
  save: () => Promise.resolve(),
  deleteFor: () => Promise.resolve(),
  delete: () => Promise.resolve(),
};

const _liftMetadataRepo: ILiftMetadataRepository = {
  getMetadata: () => Promise.resolve(null),
  listMetadata: () => Promise.resolve([]),
  lockSubstitutions: () => Promise.resolve(),
  upsertMetadata: (_lift, _patch) =>
    Promise.resolve({
      lift: '',
      muscleGroups: [],
      secondaryMuscleGroups: [],
      substitutions: [],
      foundational: false,
      progression: null,
      progressionIncrement: null,
      repsLow: null,
      repsHigh: null,
      demoUrl: null,
    }),
  deleteMetadata: () => Promise.resolve(),
};

const _strengthGoalRepo: IStrengthGoalRepository = {
  getGoals: () => Promise.resolve([]),
  upsertGoal: (_program, goal) => Promise.resolve(goal),
  deleteGoal: () => Promise.resolve(),
  importGoals: () => Promise.resolve({ created: 0, updated: 0, skipped: 0 }),
};

const _workoutLiftOverrideRepo: IWorkoutLiftOverrideRepository = {
  getOverrides: () => Promise.resolve([]),
  getOverridesForMacrocycle: () => Promise.resolve(new Map()),
  upsertOverride: () => Promise.resolve(),
  lockOverrides: () => Promise.resolve(),
  restoreOccurrence: () => Promise.resolve(),
  dropOverrides: () => Promise.resolve(),
  deleteOverridesForWorkouts: () => Promise.resolve(),
  deleteOverride: () => Promise.resolve(),
};

const _macrocycleScheduledWorkoutRepo: IMacrocycleScheduledWorkoutRepository = {
  getScheduledWorkouts: () => Promise.resolve([]),
  saveScheduledWorkouts: () => Promise.resolve(),
};

const _workoutSkipOverrideRepo: IWorkoutSkipOverrideRepository = {
  getSkipsForMacrocycle: () => Promise.resolve(new Set<number>()),
  getSkipReasonsForMacrocycle: () => Promise.resolve(new Map<number, WorkoutSkip>()),
  listAllSkips: () => Promise.resolve([]),
  skipWorkout: () => Promise.resolve(),
  unskipWorkout: () => Promise.resolve(),
  unskipWorkouts: () => Promise.resolve(),
};

const _workoutEndMarkRepo: IWorkoutEndMarkRepository = {
  getEndedForMacrocycle: () => Promise.resolve(new Set<number>()),
  endWorkout: () => Promise.resolve(),
  endWorkouts: () => Promise.resolve(),
  clearEnds: () => Promise.resolve(),
};

const _userSettingsRepo: IUserSettingsRepository = {
  getSettings: () =>
    Promise.resolve({
      activeProgram: null,
      workoutSchedule: null,
      defaultWeightIncrement: null,
      unit: null,
      lengthUnit: 'in',
      defaultProgression: null,
      bodyFatFormula: null,
      midThighDistanceCm: 15.24,
      phaseSuggestionDays: 14,
      complianceGoal: 90,
    }),
  upsertSettings: () =>
    Promise.resolve({
      activeProgram: null,
      workoutSchedule: null,
      defaultWeightIncrement: null,
      unit: null,
      lengthUnit: 'in',
      defaultProgression: null,
      bodyFatFormula: null,
      midThighDistanceCm: 15.24,
      phaseSuggestionDays: 14,
      complianceGoal: 90,
    }),
  getTimerSettings: () => Promise.resolve(null),
  setTimerSettings: () => Promise.resolve(),
  getEquipment: () => Promise.resolve(null),
  setEquipment: () => Promise.resolve(),
  getPhysique: () => Promise.resolve({ age: null, ageSetOn: null, settings: null, maintenanceRange: null }),
  getSettingsWithPhysique: () =>
    Promise.resolve({
      settings: {
        activeProgram: null,
        workoutSchedule: null,
        defaultWeightIncrement: null,
        unit: null,
        lengthUnit: 'in',
        defaultProgression: null,
        bodyFatFormula: null,
        midThighDistanceCm: 15.24,
        phaseSuggestionDays: 14,
        complianceGoal: 90,
      },
      physique: { age: null, ageSetOn: null, settings: null, maintenanceRange: null },
    }),
  updatePhysique: () =>
    Promise.resolve({ age: 30, ageSetOn: '2026-12-14', settings: {}, maintenanceRange: { bottom: 160, top: 175, unit: 'lbs' } }),
};

const _customProgram = { id: '', name: '', description: null, baseTemplate: null, lengthWeeks: null, createdAt: '', specs: [] };
const _customProgramRepo: ICustomProgramRepository = {
  list: () => Promise.resolve([]),
  listKnownPrograms: () => Promise.resolve([]),
  get: () => Promise.resolve(_customProgram),
  exists: () => Promise.resolve(false),
  create: () => Promise.resolve(_customProgram),
  update: () => Promise.resolve(_customProgram),
  delete: () => Promise.resolve(),
};

const _customLiftRepo: ICustomLiftRepository = {
  list: () => Promise.resolve([]),
  create: (input) =>
    Promise.resolve({
      id: '',
      userId: '',
      name: input.name,
      classification: input.classification,
      movementProfile: input.movementProfile ?? { patterns: [], jointActions: [], complexity: 'simple' },
      isBodyweightComponent: input.isBodyweightComponent ?? false,
      isCustom: true,
      createdAt: new Date(),
    }),
  update: (id, _patch) =>
    Promise.resolve({
      id,
      userId: '',
      name: '',
      classification: 'compound',
      movementProfile: { patterns: [], jointActions: [], complexity: 'simple' },
      isBodyweightComponent: false,
      isCustom: true,
      createdAt: new Date(),
    }),
  delete: () => Promise.resolve(),
};

const _liftModificationRepo: ILiftModificationRepository = {
  list: () => Promise.resolve([]),
  create: (input) =>
    Promise.resolve({
      id: '',
      userId: '',
      lift: input.lift,
      name: input.name,
      description: input.description ?? '',
      maxMode: input.maxMode ?? 'none',
      takesAmount: false,
      defaultAmount: null,
      archivedAt: null,
      createdAt: new Date(),
    }),
  update: (id) => Promise.reject(new Error(id)),
  delete: () => Promise.resolve(),
  getMaxes: () => Promise.resolve([]),
  saveMaxes: () => Promise.resolve(),
  deleteAllMaxes: () => Promise.resolve(),
};

const _barbellComplexRepo: IBarbellComplexRepository = {
  list: () => Promise.resolve([]),
  create: (input) =>
    Promise.resolve({
      id: '',
      userId: '',
      name: input.name,
      components: input.components,
      interval: input.interval,
      trainingMax: input.trainingMax,
      createdAt: new Date(),
    }),
  update: (id) => Promise.reject(new Error(id)),
  delete: () => Promise.resolve(),
};

const _savedGroupRepo: ISavedGroupRepository = {
  list: () => Promise.resolve([]),
  create: (input) => Promise.resolve({ id: '', userId: '', name: input.name, lifts: input.lifts, createdAt: new Date() }),
  update: (id) => Promise.reject(new Error(id)),
  delete: () => Promise.resolve(),
};

const _proposedAdditionRepo: IProposedAdditionRepository = {
  list: () => Promise.resolve([]),
  get: (id) => Promise.reject(new Error(id)),
  count: () => Promise.resolve(0),
  create: (input) => Promise.resolve({ id: '', userId: '', ...input, createdAt: new Date(), updatedAt: new Date() }),
  update: (id) => Promise.reject(new Error(id)),
  delete: () => Promise.resolve(),
};

const _phaseStretchRepo: IPhaseStretchRepository = {
  lockSetting: () => Promise.resolve(),
  list: () => Promise.resolve([]),
  create: (input) =>
    Promise.resolve({ id: '', userId: '', ...input, focusSuggestionDismissed: false, createdAt: new Date() }),
  update: (id) => Promise.reject(new Error(id)),
  delete: () => Promise.resolve(),
};

const _programDayGroupRepo: IProgramDayGroupRepository = {
  list: () => Promise.resolve([]),
  create: (input) => Promise.resolve({ id: '', userId: '', ...input, createdAt: new Date() }),
  delete: () => Promise.resolve(),
};

const _focusRepo: IFocusRepository = {
  listBlocks: () => Promise.resolve([]),
  getBlock: () => Promise.resolve(null),
  lockBlocks: () => Promise.resolve([]),
  createBlock: (block) => Promise.resolve({ ...block, version: 1 }),
  createBlocksIfAbsent: (): Promise<void> => Promise.resolve(),
  updateBlock: (id) => Promise.reject(new Error(id)),
  deleteBlock: (): Promise<void> => Promise.resolve(),
  setPriorities: (): Promise<void> => Promise.resolve(),
  getBudget: () => Promise.resolve({ ...DEFAULT_FOCUS_BUDGET }),
  setBudget: (budget) => Promise.resolve(budget),
  getDayState: () => Promise.resolve(null),
  getDayStatesForMacrocycle: () => Promise.resolve(new Map()),
  saveDayState: (_program, _macrocycleNum, _workoutNum, state) => Promise.resolve(state),
  deleteDayStates: (): Promise<void> => Promise.resolve(),
};

const _macrocycleRepo: IMacrocycleRepository = {
  tryLockShared: () => Promise.resolve(true),
  lockExclusive: () => Promise.resolve(true),
  tryLockImport: () => Promise.resolve(true),
  list: () => Promise.resolve([]),
  listAll: () => Promise.resolve([]),
  update: () => Promise.resolve(),
  findById: () => Promise.resolve(null),
  findByNumber: () => Promise.resolve(null),
  highestNumber: () => Promise.resolve(0),
  create: (row) =>
    Promise.resolve({
      ...row,
      id: 'id',
      endDate: row.endDate ?? null,
      statusChosen: false,
      unmatched: false,
      importedThrough: null,
      lengthWeeks: null,
    }),
  createMany: (): Promise<void> => Promise.resolve(),
  ensure: (): Promise<void> => Promise.resolve(),
  close: (): Promise<void> => Promise.resolve(),
  delete: (): Promise<void> => Promise.resolve(),
  deleteAllExcept: (): Promise<void> => Promise.resolve(),
  numbersInUse: () => Promise.resolve([]),
  rewriteNumbers: () => Promise.resolve(0),
};

const _importBatchRepo: IImportBatchRepository = {
  save: (): Promise<void> => Promise.resolve(),
  findById: () => Promise.resolve(null),
  deleteById: (): Promise<void> => Promise.resolve(),
  listWithKeysOn: () => Promise.resolve([]),
  listWithKeys: () => Promise.resolve([]),
  updatePreImages: (): Promise<void> => Promise.resolve(),
  listGroup: () => Promise.resolve([]),
  listSummaries: () => Promise.resolve([]),
  listChoosing: () => Promise.resolve([]),
  updateMacrocycles: (): Promise<void> => Promise.resolve(),
  listOverwrites: () => Promise.resolve([]),
  listByIds: () => Promise.resolve([]),
};

const _repositoryBundle: RepositoryBundle = {
  barbellComplex: _barbellComplexRepo,
  bodyMeasurement: _bodyMeasurementRepo,
  bodyWeight: _bodyWeightRepo,
  customLift: _customLiftRepo,
  customProgram: _customProgramRepo,
  focus: _focusRepo,
  macrocycle: _macrocycleRepo,
  macrocycleDashboard: _macrocycleDashboardRepo,
  macrocycleScheduledWorkout: _macrocycleScheduledWorkoutRepo,
  liftAlias: _liftAliasRepo,
  liftMetadata: _liftMetadataRepo,
  liftingProgramSpec: _programSpecRepo,
  liftModification: _liftModificationRepo,
  liftRecord: _liftRecordRepo,
  phaseStretch: _phaseStretchRepo,
  programDayGroup: _programDayGroupRepo,
  programPhilosophy: _programPhilosophyRepo,
  proposedAddition: _proposedAdditionRepo,
  savedGroup: _savedGroupRepo,
  strengthGoal: _strengthGoalRepo,
  supplement: {
    load: () => Promise.reject(new Error('not implemented')),
    changes: () => Promise.resolve([]),
    allChanges: () => Promise.resolve([]),
    changesThrough: () => Promise.resolve([]),
    firstChangeDate: () => Promise.resolve(null),
    lastRemoved: () => Promise.resolve(undefined),
    write: () => Promise.reject(new Error('not implemented')),
  },
  idempotencyKey: {
    claim: () => Promise.resolve(null),
    save: (): Promise<void> => Promise.resolve(),
  },
  googleSheetLink: {
    getLink: () => Promise.resolve(null),
    saveLink: (): Promise<void> => Promise.resolve(),
    deleteLink: (): Promise<void> => Promise.resolve(),
    takeMirrorLease: () => Promise.resolve(null),
    releaseMirrorLease: (): Promise<void> => Promise.resolve(),
    recordMirrored: () => Promise.resolve(false),
    markNeedsRelink: (): Promise<void> => Promise.resolve(),
    markSheetMissing: (): Promise<void> => Promise.resolve(),
    putOauthRequest: (): Promise<void> => Promise.resolve(),
    takeOauthRequest: () => Promise.resolve(null),
  },
  trainingMax: _trainingMaxRepo,
  trainingMaxHistory: _trainingMaxHistoryRepo,
  trainingData: {
    read: () => Promise.reject(new Error('not implemented')),
    counts: () => Promise.reject(new Error('not implemented')),
    lockRows: () => Promise.reject(new Error('not implemented')),
    clear: () => Promise.reject(new Error('not implemented')),
    insertMissing: () => Promise.reject(new Error('not implemented')),
    discardChanges: () => Promise.reject(new Error('not implemented')),
  },
  dataSnapshot: {
    create: () => Promise.reject(new Error('not implemented')),
    list: () => Promise.resolve([]),
    get: () => Promise.resolve(null),
    delete: () => Promise.resolve(false),
  },
  userDataExport: {
    readAll: () => Promise.reject(new Error('not implemented')),
    readLiftRecords: () => Promise.reject(new Error('not implemented')),
    readLiftRecordGroups: () => Promise.reject(new Error('not implemented')),
  },
  userSettings: _userSettingsRepo,
  workout: _workoutRepo,
  workoutDateOverride: _workoutDateOverrideRepo,
  workoutLiftOverride: _workoutLiftOverrideRepo,
  workoutSkipOverride: _workoutSkipOverrideRepo,
  workoutEndMark: _workoutEndMarkRepo,
  importBatch: _importBatchRepo,
};

const _repositoryFactory: IRepositoryFactory = {
  forUser: (): Promise<RepositoryBundle> => Promise.resolve(_repositoryBundle),
};

// Suppress "declared but never read" errors — these variables exist solely
// to trigger structural type checking at compile time.
void _authProvider;
void _macrocycleDashboardRepo;
void _programSpecRepo;
void _liftRecordRepo;
void _trainingMaxRepo;
void _trainingMaxHistoryRepo;
void _workoutRepo;
void _liftMetadataRepo;
void _strengthGoalRepo;
void _workoutDateOverrideRepo;
void _workoutLiftOverrideRepo;
void _macrocycleScheduledWorkoutRepo;
void _userSettingsRepo;
void _repositoryBundle;
void _repositoryFactory;
