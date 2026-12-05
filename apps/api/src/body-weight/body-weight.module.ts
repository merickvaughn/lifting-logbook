import { Module } from '@nestjs/common';
import { BodyWeightController } from './body-weight.controller';

@Module({
  controllers: [BodyWeightController],
})
export class BodyWeightModule {}
