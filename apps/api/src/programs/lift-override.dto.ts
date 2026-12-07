import { IsIn, IsString, ValidateIf } from 'class-validator';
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
}
