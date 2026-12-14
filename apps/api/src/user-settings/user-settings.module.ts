import { Module } from '@nestjs/common';
import { PhysiqueSettingsController, UserSettingsController } from './user-settings.controller';

@Module({
  controllers: [UserSettingsController, PhysiqueSettingsController],
})
export class UserSettingsModule {}
