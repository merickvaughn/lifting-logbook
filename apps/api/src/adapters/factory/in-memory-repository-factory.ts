import { Injectable } from '@nestjs/common';
import { LiftRecord } from '@lifting-logbook/core';
import { AuthUser } from '../../ports/auth';
import { IRepositoryFactory, RepositoryBundle } from '../../ports/factory';
import { InMemoryBarbellComplexRepository } from '../in-memory/barbell-complex.adapter';
import { InMemoryBodyMeasurementRepository } from '../in-memory/body-measurement.adapter';
import { InMemoryBodyWeightRepository } from '../in-memory/body-weight.adapter';
import { InMemoryCustomLiftRepository } from '../in-memory/custom-lift.adapter';
import { InMemoryCustomProgramRepository } from '../in-memory/custom-program.adapter';
import { InMemoryFocusRepository } from '../in-memory/focus.adapter';
import { InMemorySupplementRepository } from '../in-memory/supplement.adapter';
import { InMemoryGoogleSheetLinkRepository } from '../in-memory/google-sheet-link.adapter';
import { InMemoryIdempotencyKeyRepository } from '../in-memory/idempotency-key.adapter';
import { InMemoryMacrocycleDashboardRepository } from '../in-memory/macrocycle-dashboard.adapter';
import { InMemoryMacrocycleRepository } from '../in-memory/macrocycle.adapter';
import { InMemoryMacrocycleScheduledWorkoutRepository } from '../in-memory/macrocycle-scheduled-workout.adapter';
import { InMemoryImportBatchRepository } from '../in-memory/import-batch.adapter';
import { InMemoryLiftAliasRepository } from '../in-memory/lift-alias.adapter';
import { InMemoryLiftMetadataRepository } from '../in-memory/lift-metadata.adapter';
import { InMemoryLiftingProgramSpecRepository } from '../in-memory/lifting-program-spec.adapter';
import { InMemoryLiftModificationRepository } from '../in-memory/lift-modification.adapter';
import { InMemoryLiftRecordRepository } from '../in-memory/lift-record.adapter';
import { InMemoryProgramPhilosophyRepository } from '../in-memory/program-philosophy.adapter';
import { InMemoryProgramDayGroupRepository } from '../in-memory/program-day-group.adapter';
import { InMemorySavedGroupRepository } from '../in-memory/saved-group.adapter';
import { InMemoryProposedAdditionRepository } from '../in-memory/proposed-addition.adapter';
import { InMemoryPhaseStretchRepository } from '../in-memory/phase-stretch.adapter';
import { InMemoryStrengthGoalRepository } from '../in-memory/strength-goal.adapter';
import { InMemoryTrainingMaxRepository } from '../in-memory/training-max.adapter';
import { InMemoryTrainingMaxHistoryRepository } from '../in-memory/training-max-history.adapter';
import { InMemoryUserDataExportRepository } from '../in-memory/user-data-export.adapter';
import { InMemoryUserSettingsRepository } from '../in-memory/user-settings.adapter';
import { InMemoryWorkoutDateOverrideRepository } from '../in-memory/workout-date-override.adapter';
import { InMemoryWorkoutLiftOverrideRepository } from '../in-memory/workout-lift-override.adapter';
import { InMemoryWorkoutRepository } from '../in-memory/workout.adapter';
import { InMemoryWorkoutSkipOverrideRepository } from '../in-memory/workout-skip-override.adapter';
import { InMemoryWorkoutEndMarkRepository } from '../in-memory/workout-end-mark.adapter';
import { SEED_PROGRAM, seedLiftRecords, seedMacrocycleRow } from '../in-memory/fixtures';
import { numberedStoresIn } from '../in-memory/renumber';
import { InMemoryDataSnapshotRepository } from '../in-memory/data-snapshot.adapter';
import { InMemoryTrainingDataRepository, trainingStoresIn } from '../in-memory/training-data.adapter';
import { withMacrocycleFocusEnds } from './macrocycle-focus-ends';

// The dev seed user gets pre-populated training maxes so existing tests that
// rely on seeded data continue to work without additional setup.
const SEED_USER_ID = process.env.DEV_USER_ID || 'dev-token';

@Injectable()
export class InMemoryRepositoryFactory implements IRepositoryFactory {
  private readonly bundles = new Map<string, RepositoryBundle>();

  async forUser(user: AuthUser): Promise<RepositoryBundle> {
    if (!this.bundles.has(user.id)) {
      const preSeed = user.id === SEED_USER_ID;
      // liftRecord and workout share one backing store so POSTed records are
      // immediately visible via GET /workouts/:workoutNum (mirrors Prisma behavior).
      const sharedRecords: Map<string, LiftRecord[]> = preSeed
        ? new Map([[SEED_PROGRAM, seedLiftRecords()]])
        : new Map();
      const customLift = new InMemoryCustomLiftRepository(user.id);
      const barbellComplex = new InMemoryBarbellComplexRepository(user.id);
      const savedGroup = new InMemorySavedGroupRepository(user.id);
      const strengthGoal = new InMemoryStrengthGoalRepository();
      const trainingMax = new InMemoryTrainingMaxRepository(preSeed);
      const userSettings = new InMemoryUserSettingsRepository();
      const macrocycle = new InMemoryMacrocycleRepository(preSeed ? [seedMacrocycleRow()] : []);
      const trainingData = new InMemoryTrainingDataRepository();
      const supplement = new InMemorySupplementRepository();
      const googleSheetLink = new InMemoryGoogleSheetLinkRepository();
      // One store for custom programs and their spec rows, as Prisma has one table (#1667).
      const customProgram = new InMemoryCustomProgramRepository();
      const liftingProgramSpec = new InMemoryLiftingProgramSpecRepository(preSeed, customProgram);
      // Weigh-ins are measurements of kind weight, as in Prisma's one table (#1865).
      const bodyMeasurement = new InMemoryBodyMeasurementRepository();
      const programDayGroup = new InMemoryProgramDayGroupRepository(user.id);
      const proposedAddition = new InMemoryProposedAdditionRepository(user.id, (id) => customProgram.exists(id));
      const bundle: RepositoryBundle = {
        dataSnapshot: new InMemoryDataSnapshotRepository(),
        trainingData,
        barbellComplex,
        bodyMeasurement,
        bodyWeight: new InMemoryBodyWeightRepository(bodyMeasurement),
        customLift,
        customProgram,
        focus: new InMemoryFocusRepository(),
        googleSheetLink,
        idempotencyKey: new InMemoryIdempotencyKeyRepository(),
        macrocycle,
        macrocycleDashboard: new InMemoryMacrocycleDashboardRepository(preSeed),
        macrocycleScheduledWorkout: new InMemoryMacrocycleScheduledWorkoutRepository(),
        importBatch: new InMemoryImportBatchRepository(),
        liftAlias: new InMemoryLiftAliasRepository(user.id),
        liftMetadata: new InMemoryLiftMetadataRepository(),
        liftingProgramSpec,
        liftModification: new InMemoryLiftModificationRepository(user.id, sharedRecords),
        liftRecord: new InMemoryLiftRecordRepository(sharedRecords),
        phaseStretch: new InMemoryPhaseStretchRepository(user.id),
        programDayGroup,
        programPhilosophy: new InMemoryProgramPhilosophyRepository(),
        proposedAddition,
        savedGroup,
        strengthGoal,
        supplement,
        trainingMax,
        trainingMaxHistory: new InMemoryTrainingMaxHistoryRepository(),
        userDataExport: new InMemoryUserDataExportRepository(
          sharedRecords,
          trainingMax,
          strengthGoal,
          customLift,
          barbellComplex,
          savedGroup,
          userSettings,
          supplement,
          googleSheetLink,
          liftingProgramSpec,
          programDayGroup,
          proposedAddition,
        ),
        userSettings,
        workout: new InMemoryWorkoutRepository(sharedRecords),
        workoutDateOverride: new InMemoryWorkoutDateOverrideRepository(),
        workoutLiftOverride: new InMemoryWorkoutLiftOverrideRepository(),
        workoutSkipOverride: new InMemoryWorkoutSkipOverrideRepository(),
        workoutEndMark: new InMemoryWorkoutEndMarkRepository(),
      };
      // Every other store that holds a number, so a renumbering or delete reaches them all (#1199).
      macrocycle.attachNumbered(numberedStoresIn(bundle));
      // Every store holding a table Clear data removes (#1309).
      trainingData.attach(trainingStoresIn(bundle));
      // Wrapped after the stores are attached, which find the focus store by its own class.
      this.bundles.set(user.id, withMacrocycleFocusEnds(bundle));
    }
    return this.bundles.get(user.id)!;
  }
}
