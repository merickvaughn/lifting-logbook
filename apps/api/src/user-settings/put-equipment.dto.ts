import { ArrayUnique, IsArray, IsIn, ValidateIf } from 'class-validator';
import type { EquipmentItem, PutEquipmentRequest } from '@lifting-logbook/types';
import { EQUIPMENT_ITEMS } from '@lifting-logbook/types/values';

/** PUT /equipment (#2287). Each item is on the checklist and named once, which also bounds the list. */
export class PutEquipmentDto implements PutEquipmentRequest {
  // null clears the list, which counts as having everything. A body without the field is refused,
  // so a mistyped one can't clear it.
  @ValidateIf((o: PutEquipmentDto) => o.equipment !== null)
  @IsArray()
  @ArrayUnique()
  @IsIn(EQUIPMENT_ITEMS.map(({ id }) => id), { each: true })
  equipment!: EquipmentItem[] | null;
}
