import { IsIn, IsNumber, IsOptional, IsString } from 'class-validator';
import type { UpsertStrengthGoalRequest } from '@lifting-logbook/types';

export class UpsertStrengthGoalDto implements UpsertStrengthGoalRequest {
  @IsString()
  @IsIn(['absolute', 'relative'])
  goalType!: 'absolute' | 'relative';

  @IsNumber()
  @IsOptional()
  target?: number;

  @IsString()
  @IsIn(['lbs', 'kg'])
  unit!: 'lbs' | 'kg';

  @IsNumber()
  @IsOptional()
  ratio?: number;
}
