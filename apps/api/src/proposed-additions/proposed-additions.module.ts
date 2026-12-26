import { Module } from '@nestjs/common';
import { ProposedAdditionController } from './proposed-addition.controller';

@Module({
  controllers: [ProposedAdditionController],
})
export class ProposedAdditionsModule {}
