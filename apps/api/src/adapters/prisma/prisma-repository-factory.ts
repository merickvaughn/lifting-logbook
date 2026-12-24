import { Injectable } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { ClsService } from 'nestjs-cls';
import { AuthUser } from '../../ports/auth';
import { IRepositoryFactory, RepositoryBundle } from '../../ports/factory';
import { PrismaService } from './prisma.service';
import { RLS_TX_CLIENT } from './rls-context';
import { PrismaBarbellComplexRepository } from './barbell-complex.repository';
import { PrismaBodyMeasurementRepository } from './body-measurement.repository';
import { PrismaBodyWeightRepository } from './body-weight.repository';
import { PrismaCustomLiftRepository } from './custom-lift.repository';
import { PrismaCustomProgramRepository } from './custom-program.repository';
import { PrismaDataSnapshotRepository } from './data-snapshot.repository';
import { PrismaTrainingDataRepository } from './training-data.repository';
import { PrismaFocusRepository } from './focus.repository';
import { PrismaGoogleSheetLinkRepository } from './google-sheet-link.repository';
import { PrismaIdempotencyKeyRepository } from './idempotency-key.repository';
import { PrismaMacrocycleDashboardRepository } from './macrocycle-dashboard.repository';
import { PrismaMacrocycleRepository } from './macrocycle.repository';
import { PrismaMacrocycleScheduledWorkoutRepository } from './macrocycle-scheduled-workout.repository';
import { PrismaImportBatchRepository } from './import-batch.repository';
import { PrismaLiftAliasRepository } from './lift-alias.repository';
import { PrismaLiftMetadataRepository } from './lift-metadata.repository';
import { PrismaLiftModificationRepository } from './lift-modification.repository';
import { PrismaLiftRecordRepository } from './lift-record.repository';
import { PrismaProgramDayGroupRepository } from './program-day-group.repository';
import { PrismaSavedGroupRepository } from './saved-group.repository';
import { PrismaProposedAdditionRepository } from './proposed-addition.repository';
import { PrismaPhaseStretchRepository } from './phase-stretch.repository';
import { PrismaStrengthGoalRepository } from './strength-goal.repository';
import { PrismaSupplementRepository } from './supplement.repository';
import { PrismaTrainingMaxRepository } from './training-max.repository';
import { PrismaTrainingMaxHistoryRepository } from './training-max-history.repository';
import { PrismaWorkoutDateOverrideRepository } from './workout-date-override.repository';
import { PrismaWorkoutLiftOverrideRepository } from './workout-lift-override.repository';
import { PrismaWorkoutSkipOverrideRepository } from './workout-skip-override.repository';
import { PrismaWorkoutEndMarkRepository } from './workout-end-mark.repository';
import { PrismaWorkoutRepository } from './workout.repository';
import { HybridLiftingProgramSpecRepository } from './hybrid-program-spec.repository';
import { InMemoryProgramPhilosophyRepository } from '../in-memory/program-philosophy.adapter';
import { InMemoryLiftingProgramSpecRepository } from '../in-memory/lifting-program-spec.adapter';
import { PrismaUserDataExportRepository } from './user-data-export.repository';
import { PrismaUserSettingsRepository } from './user-settings.repository';
import { withMacrocycleFocusEnds } from '../factory/macrocycle-focus-ends';

@Injectable()
export class PrismaRepositoryFactory implements IRepositoryFactory {
  // Built-in program philosophy is user-independent, so it can be a singleton. The
  // spec repo's custom-program branch must be scoped to the requesting user, so a
  // thin per-user wrapper is built in forUser() — but its built-in spec data is
  // global, so the in-memory delegate is shared here rather than rebuilt (and
  // re-seeded) on every request.
  private readonly philosophyRepo = new InMemoryProgramPhilosophyRepository();
  private readonly inMemorySpecRepo = new InMemoryLiftingProgramSpecRepository();

  constructor(
    private readonly prisma: PrismaService,
    private readonly cls: ClsService,
  ) {}

  // Per request, RlsInterceptor opens a transaction (with app.current_user_id set) and stashes
  // its transaction client in CLS. Routing every repository through that client keeps the RLS GUC
  // in scope for all of the request's queries. Outside a request (no active CLS context) the base
  // client is used — repositories then run with no GUC, which is fail-closed against userId tables.
  private client(): PrismaClient {
    const tx = this.cls.isActive()
      ? (this.cls.get(RLS_TX_CLIENT) as PrismaClient | undefined)
      : undefined;
    return tx ?? this.prisma;
  }

  async forUser(user: AuthUser): Promise<RepositoryBundle> {
    const db = this.client();
    return withMacrocycleFocusEnds({
      barbellComplex: new PrismaBarbellComplexRepository(db, user.id),
      bodyMeasurement: new PrismaBodyMeasurementRepository(db, user.id),
      bodyWeight: new PrismaBodyWeightRepository(db, user.id),
      customLift: new PrismaCustomLiftRepository(db, user.id),
      customProgram: new PrismaCustomProgramRepository(db, user.id),
      dataSnapshot: new PrismaDataSnapshotRepository(db, user.id),
      focus: new PrismaFocusRepository(db, user.id),
      googleSheetLink: new PrismaGoogleSheetLinkRepository(db, user.id),
      idempotencyKey: new PrismaIdempotencyKeyRepository(db, user.id),
      macrocycle: new PrismaMacrocycleRepository(db, user.id),
      macrocycleDashboard: new PrismaMacrocycleDashboardRepository(db, user.id),
      macrocycleScheduledWorkout: new PrismaMacrocycleScheduledWorkoutRepository(db, user.id),
      importBatch: new PrismaImportBatchRepository(db, user.id),
      liftAlias: new PrismaLiftAliasRepository(db, user.id),
      liftMetadata: new PrismaLiftMetadataRepository(db, user.id),
      liftModification: new PrismaLiftModificationRepository(db, user.id),
      liftRecord: new PrismaLiftRecordRepository(db, user.id),
      phaseStretch: new PrismaPhaseStretchRepository(db, user.id),
      programDayGroup: new PrismaProgramDayGroupRepository(db, user.id),
      programPhilosophy: this.philosophyRepo,
      proposedAddition: new PrismaProposedAdditionRepository(db, user.id),
      savedGroup: new PrismaSavedGroupRepository(db, user.id),
      strengthGoal: new PrismaStrengthGoalRepository(db, user.id),
      supplement: new PrismaSupplementRepository(db, user.id),
      trainingMax: new PrismaTrainingMaxRepository(db, user.id),
      trainingMaxHistory: new PrismaTrainingMaxHistoryRepository(db, user.id),
      trainingData: new PrismaTrainingDataRepository(db, user.id),
      userDataExport: new PrismaUserDataExportRepository(db, user.id),
      userSettings: new PrismaUserSettingsRepository(db, user.id),
      workout: new PrismaWorkoutRepository(db, user.id),
      workoutDateOverride: new PrismaWorkoutDateOverrideRepository(db, user.id),
      workoutLiftOverride: new PrismaWorkoutLiftOverrideRepository(db, user.id),
      workoutSkipOverride: new PrismaWorkoutSkipOverrideRepository(db, user.id),
      workoutEndMark: new PrismaWorkoutEndMarkRepository(db, user.id),
      liftingProgramSpec: new HybridLiftingProgramSpecRepository(
        db,
        user.id,
        this.inMemorySpecRepo,
      ),
    });
  }
}
