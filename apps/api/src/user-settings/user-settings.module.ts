import { Module } from '@nestjs/common';
import { EquipmentController, PhysiqueSettingsController, UserSettingsController } from './user-settings.controller';

@Module({
  controllers: [UserSettingsController, PhysiqueSettingsController, EquipmentController],
})
export class UserSettingsModule {}
