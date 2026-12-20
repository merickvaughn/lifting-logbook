import { IsBoolean, IsIn, IsString, ValidateIf } from 'class-validator';
import type {
  CreatePhaseStretchRequest,
  PhaseSetting,
  UpdatePhaseStretchRequest,
} from '@lifting-logbook/types';
import {
  ALL_PHASES,
} from '@lifting-logbook/types/values';

const SETTINGS: PhaseSetting[] = ['diet', 'training'];

// The dates are checked as calendar dates in the controller, by parseIsoDateParam, which names
// the field in its 400; the phase is checked against the setting there too.
export class CreatePhaseStretchDto implements CreatePhaseStretchRequest {
  @IsIn(SETTINGS)
  setting!: PhaseSetting;

  @IsIn(ALL_PHASES)
  phase!: string;

  @IsString()
  startDate!: string;

  // Absent or null leaves the stretch open.
  @ValidateIf((o: CreatePhaseStretchDto) => o.endDate !== undefined && o.endDate !== null)
  @IsString()
  endDate?: string | null;
}

// @ValidateIf, not @IsOptional(): see UpdateCustomLiftDto's comment on why an explicit `null` must
// not pass where it means nothing. `endDate: null` does mean something here: it reopens the stretch.
export class UpdatePhaseStretchDto implements UpdatePhaseStretchRequest {
  @ValidateIf((o: UpdatePhaseStretchDto) => o.ifPhase !== undefined)
  @IsIn(ALL_PHASES)
  ifPhase?: string;

  @ValidateIf((o: UpdatePhaseStretchDto) => o.phase !== undefined)
  @IsIn(ALL_PHASES)
  phase?: string;

  @ValidateIf((o: UpdatePhaseStretchDto) => o.startDate !== undefined)
  @IsString()
  startDate?: string;

  @ValidateIf((o: UpdatePhaseStretchDto) => o.endDate !== undefined && o.endDate !== null)
  @IsString()
  endDate?: string | null;

  @ValidateIf((o: UpdatePhaseStretchDto) => o.focusSuggestionDismissed !== undefined)
  @IsBoolean()
  focusSuggestionDismissed?: boolean;
}
