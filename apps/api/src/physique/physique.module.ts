import { Module } from '@nestjs/common';
import { PhysiqueController } from './physique.controller';

@Module({
  controllers: [PhysiqueController],
})
export class PhysiqueModule {}
