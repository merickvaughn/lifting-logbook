import { Module } from '@nestjs/common';
import { BarbellComplexController } from './barbell-complex.controller';
import { CustomLiftController } from './custom-lift.controller';
import { LiftAliasController } from './lift-alias.controller';
import { LiftMetadataController } from './lift-metadata.controller';
import { LiftModificationController } from './lift-modification.controller';
import { SavedGroupController } from './saved-group.controller';

@Module({
  controllers: [
    LiftMetadataController,
    CustomLiftController,
    LiftModificationController,
    BarbellComplexController,
    SavedGroupController,
    LiftAliasController,
  ],
})
export class LiftsModule {}
