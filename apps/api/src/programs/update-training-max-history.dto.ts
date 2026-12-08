import { IsBoolean, IsOptional } from 'class-validator';
import type { UpdateTrainingMaxHistoryRequest } from '@lifting-logbook/types';

export class UpdateTrainingMaxHistoryDto implements UpdateTrainingMaxHistoryRequest {
  @IsBoolean()
  @IsOptional()
  isPR?: boolean;

  @IsBoolean()
  @IsOptional()
  goalMet?: boolean;
}
