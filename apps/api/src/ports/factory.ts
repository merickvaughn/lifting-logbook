import { AuthUser } from './auth';
import { IBarbellComplexRepository } from './IBarbellComplexRepository';
import { IBodyMeasurementRepository } from './IBodyMeasurementRepository';
import { IBodyWeightRepository } from './IBodyWeightRepository';
import { ICustomLiftRepository } from './ICustomLiftRepository';
import { ICustomProgramRepository } from './ICustomProgramRepository';
import { IDataSnapshotRepository } from './IDataSnapshotRepository';
import { IFocusRepository } from './IFocusRepository';
import { IGoogleSheetLinkRepository } from './IGoogleSheetLinkRepository';
import { IIdempotencyKeyRepository } from './IIdempotencyKeyRepository';
import { IMacrocycleDashboardRepository } from './IMacrocycleDashboardRepository';
import { IMacrocycleRepository } from './IMacrocycleRepository';
import { IMacrocycleScheduledWorkoutRepository } from './IMacrocycleScheduledWorkoutRepository';
import { IImportBatchRepository } from './IImportBatchRepository';
import { ILiftAliasRepository } from './ILiftAliasRepository';
import { ILiftMetadataRepository } from './ILiftMetadataRepository';
import { ILiftingProgramSpecRepository } from './ILiftingProgramSpecRepository';
import { ILiftModificationRepository } from './ILiftModificationRepository';
import { ILiftRecordRepository } from './ILiftRecordRepository';
import { IPhaseStretchRepository } from './IPhaseStretchRepository';
import { IProgramDayGroupRepository } from './IProgramDayGroupRepository';
import { IProgramPhilosophyRepository } from './IProgramPhilosophyRepository';
import { IProposedAdditionRepository } from './IProposedAdditionRepository';
import { ISavedGroupRepository } from './ISavedGroupRepository';
import { IStrengthGoalRepository } from './IStrengthGoalRepository';
import { ISupplementRepository } from './ISupplementRepository';
import { ITrainingMaxHistoryRepository } from './ITrainingMaxHistoryRepository';
import { ITrainingMaxRepository } from './ITrainingMaxRepository';
import { ITrainingDataRepository } from './ITrainingDataRepository';
import { IUserDataExportRepository } from './IUserDataExportRepository';
import { IUserSettingsRepository } from './IUserSettingsRepository';
import { IWorkoutDateOverrideRepository } from './IWorkoutDateOverrideRepository';
import { IWorkoutLiftOverrideRepository } from './IWorkoutLiftOverrideRepository';
import { IWorkoutRepository } from './IWorkoutRepository';
import { IWorkoutSkipOverrideRepository } from './IWorkoutSkipOverrideRepository';
import { IWorkoutEndMarkRepository } from './IWorkoutEndMarkRepository';

export interface RepositoryBundle {
  barbellComplex: IBarbellComplexRepository;
  bodyMeasurement: IBodyMeasurementRepository;
  bodyWeight: IBodyWeightRepository;
  customLift: ICustomLiftRepository;
  customProgram: ICustomProgramRepository;
  dataSnapshot: IDataSnapshotRepository;
  focus: IFocusRepository;
  googleSheetLink: IGoogleSheetLinkRepository;
  idempotencyKey: IIdempotencyKeyRepository;
  macrocycle: IMacrocycleRepository;
  macrocycleDashboard: IMacrocycleDashboardRepository;
  macrocycleScheduledWorkout: IMacrocycleScheduledWorkoutRepository;
  importBatch: IImportBatchRepository;
  liftAlias: ILiftAliasRepository;
  liftMetadata: ILiftMetadataRepository;
  liftingProgramSpec: ILiftingProgramSpecRepository;
  liftModification: ILiftModificationRepository;
  liftRecord: ILiftRecordRepository;
  phaseStretch: IPhaseStretchRepository;
  programDayGroup: IProgramDayGroupRepository;
  programPhilosophy: IProgramPhilosophyRepository;
  /** Lifts the lifter might add to a program (#2853). Read only by its own routes and the export. */
  proposedAddition: IProposedAdditionRepository;
  savedGroup: ISavedGroupRepository;
  strengthGoal: IStrengthGoalRepository;
  supplement: ISupplementRepository;
  trainingMax: ITrainingMaxRepository;
  trainingMaxHistory: ITrainingMaxHistoryRepository;
  trainingData: ITrainingDataRepository;
  userDataExport: IUserDataExportRepository;
  userSettings: IUserSettingsRepository;
  workout: IWorkoutRepository;
  workoutDateOverride: IWorkoutDateOverrideRepository;
  workoutLiftOverride: IWorkoutLiftOverrideRepository;
  workoutSkipOverride: IWorkoutSkipOverrideRepository;
  workoutEndMark: IWorkoutEndMarkRepository;
}

export interface IRepositoryFactory {
  forUser(user: AuthUser): Promise<RepositoryBundle>;
}
