import { Module } from '@nestjs/common';
import { MeasurementsController } from './measurements.controller';

@Module({
  controllers: [MeasurementsController],
})
export class MeasurementsModule {}
