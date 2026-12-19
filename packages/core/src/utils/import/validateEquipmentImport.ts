import type { EquipmentItem, ImportError } from '@lifting-logbook/types';
import type { EquipmentImportRow } from '../parser/parseEquipment';

/** A row of `equipment.csv` whose item and answer both read. */
export interface ValidEquipmentRow extends EquipmentImportRow {
  item: EquipmentItem;
  have: boolean;
}

/**
 * Validates `equipment.csv` rows (#2287), collecting every error. Row numbers are 1-based and
 * exclude the header. A row names a checklist item and says yes or no, and each item is named once,
 * so the preview has one row per item.
 */
export function validateEquipmentImport(rows: readonly EquipmentImportRow[]): {
  valid: ValidEquipmentRow[];
  errors: ImportError[];
} {
  const errors: ImportError[] = [];
  const valid: ValidEquipmentRow[] = [];
  const firstRow = new Map<EquipmentItem, number>();
  rows.forEach((r, i) => {
    const row = i + 1;
    const fail = (field: string, message: string) => errors.push({ row, field, code: 'equipment-invalid', message });
    const { item, have } = r;
    const first = item === undefined ? undefined : firstRow.get(item);
    if (item === undefined) {
      fail('equipment', r.written === '' ? 'Equipment is empty' : `"${r.written}" isn't on the equipment checklist`);
    } else if (first !== undefined) {
      fail('equipment', `The same equipment as row ${first}`);
    } else {
      firstRow.set(item, row);
    }
    if (have === undefined) fail('have', 'Have must be Yes or No');
    if (item !== undefined && first === undefined && have !== undefined) valid.push({ ...r, item, have });
  });
  return { valid, errors };
}
