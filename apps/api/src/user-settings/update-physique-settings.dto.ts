import { IsInt, IsObject, IsOptional, Max, Min, ValidateIf } from 'class-validator';
import { AGE_LIMITS } from '@lifting-logbook/types/values';
import type { PhysiqueSettings, UpdatePhysiqueSettingsRequest } from '@lifting-logbook/types';

/**
 * PATCH /users/me/settings/physique (#2275). Only the outer shape of `settings` is checked here: the
 * controller reads it with core's `parsePhysiqueSettings`, the rules the checks themselves use,
 * rather than a second copy of them in decorators.
 */
export class UpdatePhysiqueSettingsDto implements UpdatePhysiqueSettingsRequest {
  // null clears the age; undefined leaves it unchanged. The column's CHECK holds the same limits.
  @IsOptional()
  @ValidateIf((o: UpdatePhysiqueSettingsDto) => o.age !== null)
  @IsInt()
  @Min(AGE_LIMITS.MIN_YEARS)
  @Max(AGE_LIMITS.MAX_YEARS)
  age?: number | null;

  // null puts every default back; undefined leaves them unchanged. The object check rejects a
  // primitive or an array before the controller parses it.
  @IsOptional()
  @ValidateIf((o: UpdatePhysiqueSettingsDto) => o.settings !== null)
  @IsObject()
  settings?: Partial<PhysiqueSettings> | null;
}
