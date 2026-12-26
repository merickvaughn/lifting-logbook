import { Type } from 'class-transformer';
import { IsIn, IsInt, IsNumber, IsObject, IsOptional, Max, Min, ValidateIf, ValidateNested } from 'class-validator';
import { AGE_LIMITS, WEIGHT_UNIT_OPTIONS } from '@lifting-logbook/types/values';
import type { MaintenanceRange, PhysiqueSettings, UpdatePhysiqueSettingsRequest, WeightUnit } from '@lifting-logbook/types';

/**
 * The maintenance range (#2874): both edges and the unit are required, so a range with one edge is
 * refused here. The weigh-in bounds and the order of the edges are core's
 * `findMaintenanceRangeProblem`, which the controller applies, so the form and the API share them.
 */
export class MaintenanceRangeDto implements MaintenanceRange {
  @IsNumber({ allowNaN: false, allowInfinity: false })
  bottom!: number;

  @IsNumber({ allowNaN: false, allowInfinity: false })
  top!: number;

  @IsIn(WEIGHT_UNIT_OPTIONS)
  unit!: WeightUnit;
}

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

  // null clears the range; undefined leaves it unchanged. The object check rejects a primitive the
  // nested validation would skip.
  @IsOptional()
  @ValidateIf((o: UpdatePhysiqueSettingsDto) => o.maintenanceRange !== null)
  @IsObject()
  @ValidateNested()
  @Type(() => MaintenanceRangeDto)
  maintenanceRange?: MaintenanceRangeDto | null;
}
