import { Module } from '@nestjs/common';
import { PhaseStretchController } from './phase-stretch.controller';

@Module({
  controllers: [PhaseStretchController],
})
export class PhasesModule {}
