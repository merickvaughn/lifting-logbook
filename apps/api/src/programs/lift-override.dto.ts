import { IsIn, IsInt, IsOptional, IsString, Max, Min, ValidateIf } from 'class-validator';
import { MAX_SET_OCCURRENCE } from '@lifting-logbook/core';
import { CreateLiftOverrideRequest, LiftOverrideAction } from '@lifting-logbook/types';

export class LiftOverrideDto implements CreateLiftOverrideRequest {
  @IsIn(['add', 'remove', 'replace', 'combine', 'keep'])
  action!: LiftOverrideAction;

  @IsString()
  lift!: string;

  /** Required when action is 'replace'. */
  @ValidateIf((o: LiftOverrideDto) => o.action === 'replace')
  @IsString()
  replacedBy?: string;

  // Which occurrence of `lift` a replace or remove acts on, from 0 (#1637); omitted means 0, and
  // the other actions ignore it. Bounded like a lift record's occurrence, which it names.
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(MAX_SET_OCCURRENCE)
  occurrence?: number;
}
