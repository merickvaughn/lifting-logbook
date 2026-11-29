import { ArrayMaxSize, IsArray, IsIn, IsString } from 'class-validator';
import { JOINT_ACTIONS, MOVEMENT_COMPLEXITIES, MOVEMENT_TAGS } from '@lifting-logbook/core';
import {
  JointAction,
  MovementComplexity,
  MovementProfile,
  MovementTag,
} from '@lifting-logbook/types';

/**
 * Nested request shape for a lift's combined movement profile. Validated via
 * `@ValidateNested()` + `@Type()` on the owning DTOs (the global ValidationPipe
 * runs with `whitelist: true`; nested objects are guarded by `@IsObject()` there
 * so primitives can't bypass the no-op). The allowed values come from core, which
 * the custom-lift import validates against too (#1531).
 */
export class MovementProfileDto implements MovementProfile {
  @IsArray()
  @ArrayMaxSize(MOVEMENT_TAGS.length)
  @IsIn(MOVEMENT_TAGS, { each: true })
  patterns!: MovementTag[];

  @IsArray()
  @ArrayMaxSize(JOINT_ACTIONS.length)
  @IsIn(JOINT_ACTIONS, { each: true })
  jointActions!: JointAction[];

  @IsString()
  @IsIn(MOVEMENT_COMPLEXITIES)
  complexity!: MovementComplexity;
}
