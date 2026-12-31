import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { macrocyclePlanningAgentProvider } from '../adapters/llm/macrocycle-planning-provider.factory';
import { SuggestionLlmClientModule } from '../adapters/llm/suggestion-llm-client.module';
import { importSuggestionUsageProvider } from '../import-suggestions/import-suggestion-usage';
import { ImportSuggestionsService } from '../import-suggestions/import-suggestions.service';
import { ComplianceController } from './compliance.controller';
import { MacrocycleDashboardController } from './macrocycle-dashboard.controller';
import { MacrocycleGenerationController } from './macrocycle-generation.controller';
import { MacrocycleGenerationService } from './macrocycle-generation.service';
import { MacrocycleLengthService } from './macrocycle-length.service';
import { MacrocyclePlanController } from './macrocycle-plan.controller';
import { AttachWorkoutController } from './attach-workout.controller';
import { ImportController } from './import.controller';
import { LiftRecordsController } from './lift-records.controller';
import { RecordedProgramsController } from './recorded-programs.controller';
import { ManageLiftsController } from './manage-lifts.controller';
import { NextMacrocycleController } from './next-macrocycle.controller';
import { NextMacrocycleService } from './next-macrocycle.service';
import { NonCycleReferenceController, NonCycleWorkoutsController } from './non-cycle-workouts.controller';
import { ProgramDayGroupController } from './program-day-group.controller';
import { ProgramSpecController } from './program-spec.controller';
import { ReservedProgramGuard } from './reserved-program.guard';
import { StrengthGoalsController } from './strength-goals.controller';
import { TrainingMaxesController } from './training-maxes.controller';
import { TrainingMaxHistoryController } from './training-max-history.controller';
import { RescheduleController } from './reschedule.controller';
import { SwitchProgramController } from './switch-program.controller';
import { WorkoutSkipController } from './workout-skip.controller';
import { WorkoutsController } from './workouts.controller';

@Module({
  imports: [SuggestionLlmClientModule],
  controllers: [
    ComplianceController,
    MacrocycleDashboardController,
    MacrocycleGenerationController,
    MacrocyclePlanController,
    RescheduleController,
    SwitchProgramController,
    WorkoutSkipController,
    WorkoutsController,
    StrengthGoalsController,
    TrainingMaxesController,
    TrainingMaxHistoryController,
    LiftRecordsController,
    RecordedProgramsController,
    ManageLiftsController,
    NonCycleWorkoutsController,
    NonCycleReferenceController,
    AttachWorkoutController,
    ProgramSpecController,
    ProgramDayGroupController,
    ImportController,
    NextMacrocycleController,
  ],
  providers: [
    macrocyclePlanningAgentProvider,
    importSuggestionUsageProvider,
    ImportSuggestionsService,
    MacrocycleGenerationService,
    MacrocycleLengthService,
    NextMacrocycleService,
    // After AuthModule's guard, which AppModule imports first, so an unauthenticated
    // request is still a 401.
    { provide: APP_GUARD, useClass: ReservedProgramGuard },
  ],
})
export class ProgramsModule {}
