import { IsDateString, IsOptional } from 'class-validator';
import type { InitializeMacrocycleRequest } from '@lifting-logbook/types';

export class InitializeMacrocycleDto implements InitializeMacrocycleRequest {
  @IsOptional()
  @IsDateString()
  macrocycleDate?: string;
}
