import type { ImportError } from '@lifting-logbook/types';
import { IMPORT_ERROR_FIELD_LIFT } from '@lifting-logbook/types/values';
import { MAX_LIFT_OCCURRENCE } from '../../services/maxes/complexMax';
import { DayGroupImportRow } from '../parser/parseDayGroups';

/**
 * A program-day group's identity in an import (#1845): its day and its members as written. It is the
 * preview delta's `key` and label, and so what `excludeKeys` names. A member past its day's first
 * row of the lift says which, as `Squat (2)`.
 */
export function dayGroupImportKey(row: DayGroupImportRow): string {
  const members = row.members.map(({ lift, occurrence }) => (occurrence > 1 ? `${lift} (${occurrence})` : lift));
  return `Day offset ${row.offset}: ${members.join(', ')}`;
}

/**
 * Validates `day-groups.csv` rows (#1845), collecting every error, as `validateSavedGroupImport`
 * does. Row numbers are 1-based and exclude the header. A row needs a whole `Day Offset` of 0 or
 * more, and each member a lift and a whole `Occurrence` from 1 to the most a day has of one lift. A
 * row that repeats an earlier row's group is an error, so each group has one preview row.
 *
 * Everything else the create route refuses depends on the account or on lifts as they resolve: a
 * day the program doesn't have, the number of members, a lift twice, an unknown lift, a member
 * another group of the day has. The API's plan reports those, skipping just that row.
 */
export function validateDayGroupImport(rows: DayGroupImportRow[]): {
  valid: DayGroupImportRow[];
  errors: ImportError[];
} {
  const errors: ImportError[] = [];
  // The row each group was first written on: a group twice would be two preview rows with one key.
  const firstRow = new Map<string, number>();
  const valid = rows.filter((r, i) => {
    const row = i + 1;
    const before = errors.length;
    const key = dayGroupImportKey(r);
    const first = firstRow.get(key);
    if (first === undefined) firstRow.set(key, row);
    else errors.push({ row, field: 'offset', code: 'day-group-invalid', message: `The same group as row ${first}` });
    if (!Number.isInteger(r.offset) || r.offset < 0) {
      errors.push({ row, field: 'offset', code: 'day-group-invalid', message: 'Day Offset must be a whole number from 0' });
    }
    r.members.forEach(({ lift, occurrence }, m) => {
      if (!lift) {
        errors.push({ row, field: IMPORT_ERROR_FIELD_LIFT, code: 'lift-empty', message: `Lift ${m + 1} is empty` });
      }
      if (!Number.isInteger(occurrence) || occurrence < 1 || occurrence > MAX_LIFT_OCCURRENCE + 1) {
        errors.push({
          row,
          field: 'occurrence',
          code: 'day-group-invalid',
          message: `Occurrence ${m + 1} must be a whole number from 1 to ${MAX_LIFT_OCCURRENCE + 1}`,
        });
      }
    });
    return errors.length === before;
  });
  return { valid, errors };
}
