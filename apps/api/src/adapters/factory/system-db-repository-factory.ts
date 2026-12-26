import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { Pool } from 'pg';
import { LiftRecord } from '@lifting-logbook/core';
import { AuthUser } from '../../ports/auth';
import { IRepositoryFactory, RepositoryBundle } from '../../ports/factory';
import { PrismaBarbellComplexRepository } from '../prisma/barbell-complex.repository';
import { PrismaBodyMeasurementRepository } from '../prisma/body-measurement.repository';
import { PrismaBodyWeightRepository } from '../prisma/body-weight.repository';
import { PrismaCustomLiftRepository } from '../prisma/custom-lift.repository';
import { PrismaCustomProgramRepository } from '../prisma/custom-program.repository';
import { PrismaFocusRepository } from '../prisma/focus.repository';
import { HybridLiftingProgramSpecRepository } from '../prisma/hybrid-program-spec.repository';
import { PrismaGoogleSheetLinkRepository } from '../prisma/google-sheet-link.repository';
import { InMemoryGoogleSheetLinkRepository } from '../in-memory/google-sheet-link.adapter';
import { InMemoryIdempotencyKeyRepository } from '../in-memory/idempotency-key.adapter';
import { PrismaSupplementRepository } from '../prisma/supplement.repository';
import { InMemorySupplementRepository } from '../in-memory/supplement.adapter';
import { PrismaImportBatchRepository } from '../prisma/import-batch.repository';
import { PrismaLiftModificationRepository } from '../prisma/lift-modification.repository';
import { PrismaLiftRecordRepository } from '../prisma/lift-record.repository';
import { PrismaProgramDayGroupRepository } from '../prisma/program-day-group.repository';
import { PrismaSavedGroupRepository } from '../prisma/saved-group.repository';
import { PrismaProposedAdditionRepository } from '../prisma/proposed-addition.repository';
import { PrismaPhaseStretchRepository } from '../prisma/phase-stretch.repository';
import { PrismaStrengthGoalRepository } from '../prisma/strength-goal.repository';
import { PrismaTrainingMaxRepository } from '../prisma/training-max.repository';
import { PrismaTrainingMaxHistoryRepository } from '../prisma/training-max-history.repository';
import { PrismaMacrocycleDashboardRepository } from '../prisma/macrocycle-dashboard.repository';
import { PrismaMacrocycleRepository } from '../prisma/macrocycle.repository';
import { PrismaLiftAliasRepository } from '../prisma/lift-alias.repository';
import { PrismaLiftMetadataRepository } from '../prisma/lift-metadata.repository';
import { PrismaWorkoutDateOverrideRepository } from '../prisma/workout-date-override.repository';
import { PrismaWorkoutLiftOverrideRepository } from '../prisma/workout-lift-override.repository';
import { PrismaWorkoutRepository } from '../prisma/workout.repository';
import { InMemoryBarbellComplexRepository } from '../in-memory/barbell-complex.adapter';
import { InMemoryBodyMeasurementRepository } from '../in-memory/body-measurement.adapter';
import { InMemoryBodyWeightRepository } from '../in-memory/body-weight.adapter';
import { InMemoryCustomLiftRepository } from '../in-memory/custom-lift.adapter';
import { InMemoryCustomProgramRepository } from '../in-memory/custom-program.adapter';
import { InMemoryFocusRepository } from '../in-memory/focus.adapter';
import { InMemoryMacrocycleDashboardRepository } from '../in-memory/macrocycle-dashboard.adapter';
import { InMemoryMacrocycleRepository } from '../in-memory/macrocycle.adapter';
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
import { InMemoryMacrocycleScheduledWorkoutRepository } from '../in-memory/macrocycle-scheduled-workout.adapter';
import { InMemoryUserSettingsRepository } from '../in-memory/user-settings.adapter';
import { InMemoryWorkoutDateOverrideRepository } from '../in-memory/workout-date-override.adapter';
import { InMemoryWorkoutLiftOverrideRepository } from '../in-memory/workout-lift-override.adapter';
import { InMemoryWorkoutRepository } from '../in-memory/workout.adapter';
import { PrismaMacrocycleScheduledWorkoutRepository } from '../prisma/macrocycle-scheduled-workout.repository';
import { PrismaWorkoutSkipOverrideRepository } from '../prisma/workout-skip-override.repository';
import { InMemoryWorkoutSkipOverrideRepository } from '../in-memory/workout-skip-override.adapter';
import { PrismaWorkoutEndMarkRepository } from '../prisma/workout-end-mark.repository';
import { InMemoryWorkoutEndMarkRepository } from '../in-memory/workout-end-mark.adapter';
import { PrismaUserDataExportRepository } from '../prisma/user-data-export.repository';
import { InMemoryUserDataExportRepository } from '../in-memory/user-data-export.adapter';
import { numberedStoresIn } from '../in-memory/renumber';
import { InMemoryDataSnapshotRepository } from '../in-memory/data-snapshot.adapter';
import { InMemoryTrainingDataRepository, trainingStoresIn } from '../in-memory/training-data.adapter';
import { PrismaDataSnapshotRepository } from '../prisma/data-snapshot.repository';
import { PrismaTrainingDataRepository } from '../prisma/training-data.repository';
import { PrismaUserSettingsRepository } from '../prisma/user-settings.repository';
import { withMacrocycleFocusEnds } from './macrocycle-focus-ends';

interface UserDataSourceRow {
  adapter_type: string;
  adapter_config: unknown;
}

@Injectable()
export class SystemDbRepositoryFactory implements IRepositoryFactory, OnModuleDestroy {
  private readonly pool: Pool;
  // Bundles are kept permanently — TTL eviction would discard mutable in-memory state.
  private readonly bundles = new Map<string, RepositoryBundle>();
  private readonly inFlight = new Map<string, Promise<RepositoryBundle>>();
  // Lazily initialised when the first 'postgres' adapter_type is encountered.
  private prisma: PrismaClient | null = null;
  // Static data repos are shared across all users — they hold no per-user mutable state.
  private readonly programSpecRepo = new InMemoryLiftingProgramSpecRepository();
  private readonly philosophyRepo = new InMemoryProgramPhilosophyRepository();

  constructor() {
    this.pool = new Pool({ connectionString: process.env.SYSTEM_DATABASE_URL });
  }

  async forUser(user: AuthUser): Promise<RepositoryBundle> {
    const existing = this.bundles.get(user.id);
    if (existing) return existing;

    // Single-flight: coalesce concurrent first-time requests for the same user.
    let pending = this.inFlight.get(user.id);
    if (!pending) {
      pending = this.createBundle(user.id).finally(() => {
        this.inFlight.delete(user.id);
      });
      this.inFlight.set(user.id, pending);
    }
    return pending;
  }

  private async createBundle(userId: string): Promise<RepositoryBundle> {
    const result = await this.pool.query<UserDataSourceRow>(
      'SELECT adapter_type, adapter_config FROM user_data_source WHERE user_id = $1',
      [userId],
    );

    const row = result.rows[0];
    const bundle = withMacrocycleFocusEnds(this.makeBundle(userId, row?.adapter_type ?? 'in-memory', row?.adapter_config));
    this.bundles.set(userId, bundle);
    return bundle;
  }

  // _config is reserved for per-user connection overrides (e.g. separate Postgres instances per user).
  // Currently all postgres users share USER_DATA_DATABASE_URL. Wire _config when per-user connections are needed.
  private makeBundle(userId: string, adapterType: string, _config: unknown): RepositoryBundle {
    if (adapterType === 'postgres') {
      const prisma = this.getOrCreatePrisma();
      return {
        barbellComplex: new PrismaBarbellComplexRepository(prisma, userId),
        bodyMeasurement: new PrismaBodyMeasurementRepository(prisma, userId),
        bodyWeight: new PrismaBodyWeightRepository(prisma, userId),
        customLift: new PrismaCustomLiftRepository(prisma, userId),
        customProgram: new PrismaCustomProgramRepository(prisma, userId),
        focus: new PrismaFocusRepository(prisma, userId),
        googleSheetLink: new PrismaGoogleSheetLinkRepository(prisma, userId),
        // No request transaction runs here, which the Postgres key store needs (#1662).
        idempotencyKey: new InMemoryIdempotencyKeyRepository(),
        supplement: new PrismaSupplementRepository(prisma, userId),
        macrocycle: new PrismaMacrocycleRepository(prisma, userId),
        macrocycleDashboard: new PrismaMacrocycleDashboardRepository(prisma, userId),
        macrocycleScheduledWorkout: new PrismaMacrocycleScheduledWorkoutRepository(prisma, userId),
        importBatch: new PrismaImportBatchRepository(prisma, userId),
        liftAlias: new PrismaLiftAliasRepository(prisma, userId),
        liftMetadata: new PrismaLiftMetadataRepository(prisma, userId),
        liftModification: new PrismaLiftModificationRepository(prisma, userId),
        liftRecord: new PrismaLiftRecordRepository(prisma, userId),
        phaseStretch: new PrismaPhaseStretchRepository(prisma, userId),
        programDayGroup: new PrismaProgramDayGroupRepository(prisma, userId),
        programPhilosophy: this.philosophyRepo,
        proposedAddition: new PrismaProposedAdditionRepository(prisma, userId),
        savedGroup: new PrismaSavedGroupRepository(prisma, userId),
        strengthGoal: new PrismaStrengthGoalRepository(prisma, userId),
        trainingMax: new PrismaTrainingMaxRepository(prisma, userId),
        trainingMaxHistory: new PrismaTrainingMaxHistoryRepository(prisma, userId),
        trainingData: new PrismaTrainingDataRepository(prisma, userId),
        dataSnapshot: new PrismaDataSnapshotRepository(prisma, userId),
        userDataExport: new PrismaUserDataExportRepository(prisma, userId),
        userSettings: new PrismaUserSettingsRepository(prisma, userId),
        workout: new PrismaWorkoutRepository(prisma, userId),
        workoutDateOverride: new PrismaWorkoutDateOverrideRepository(prisma, userId),
        workoutLiftOverride: new PrismaWorkoutLiftOverrideRepository(prisma, userId),
        workoutSkipOverride: new PrismaWorkoutSkipOverrideRepository(prisma, userId),
        workoutEndMark: new PrismaWorkoutEndMarkRepository(prisma, userId),
        // Custom programs' rows from the same database as `customProgram`, built-ins from the seed.
        liftingProgramSpec: new HybridLiftingProgramSpecRepository(prisma, userId, this.programSpecRepo),
      };
    }

    // liftRecord and workout share one backing store so POSTed records are
    // immediately visible via GET /workouts/:workoutNum (mirrors Prisma behavior
    // and matches InMemoryRepositoryFactory).
    const sharedRecords: Map<string, LiftRecord[]> = new Map();
    const customLift = new InMemoryCustomLiftRepository(userId);
    const barbellComplex = new InMemoryBarbellComplexRepository(userId);
    const savedGroup = new InMemorySavedGroupRepository(userId);
    const strengthGoal = new InMemoryStrengthGoalRepository();
    const trainingMax = new InMemoryTrainingMaxRepository();
    const userSettings = new InMemoryUserSettingsRepository();
    const macrocycle = new InMemoryMacrocycleRepository();
    const trainingData = new InMemoryTrainingDataRepository();
    const supplement = new InMemorySupplementRepository();
    const googleSheetLink = new InMemoryGoogleSheetLinkRepository();
    // One store for custom programs and their spec rows, as Prisma has one table (#1667). Per user,
    // unlike the shared seed, since custom programs belong to their owner.
    const customProgram = new InMemoryCustomProgramRepository();
    const liftingProgramSpec = new InMemoryLiftingProgramSpecRepository(false, customProgram);
    // Shared with the export, so Download my data carries them (#2853).
    const programDayGroup = new InMemoryProgramDayGroupRepository(userId);
    const proposedAddition = new InMemoryProposedAdditionRepository(userId, (id) => customProgram.exists(id));
    // Weigh-ins are measurements of kind weight, as in Prisma's one table (#1865).
    const bodyMeasurement = new InMemoryBodyMeasurementRepository();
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
      supplement,
      macrocycle,
      macrocycleDashboard: new InMemoryMacrocycleDashboardRepository(),
      macrocycleScheduledWorkout: new InMemoryMacrocycleScheduledWorkoutRepository(),
      importBatch: new InMemoryImportBatchRepository(),
      liftAlias: new InMemoryLiftAliasRepository(userId),
      liftMetadata: new InMemoryLiftMetadataRepository(),
      liftingProgramSpec,
      liftModification: new InMemoryLiftModificationRepository(userId, sharedRecords),
      liftRecord: new InMemoryLiftRecordRepository(sharedRecords),
      phaseStretch: new InMemoryPhaseStretchRepository(userId),
      programDayGroup,
      programPhilosophy: this.philosophyRepo,
      proposedAddition,
      savedGroup,
      strengthGoal,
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
    trainingData.attach(trainingStoresIn(bundle));
    return bundle;
  }

  private getOrCreatePrisma(): PrismaClient {
    if (!this.prisma) {
      const url = process.env.USER_DATA_DATABASE_URL;
      if (!url) {
        throw new Error(
          'USER_DATA_DATABASE_URL must be set when adapter_type=postgres is configured in user_data_source. ' +
            'This env var is separate from DATABASE_URL (the shared-DB / PrismaRepositoryFactory path).',
        );
      }
      this.prisma = new PrismaClient({ datasources: { db: { url } } });
    }
    return this.prisma;
  }

  async onModuleDestroy() {
    await Promise.all([this.pool.end(), this.prisma?.$disconnect()]);
  }
}
