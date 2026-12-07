import { ImportError, IMPORT_ERROR_FIELD_LIFT, LOAD_PCT_MAX, LOAD_PCT_MIN } from '@lifting-logbook/types';
import { LiftingProgramSpec } from '../../models';
import { lastSetPlanProblem } from '../../services/sets/lastSetPlan';
import { PROGRAM_GROUP_PATTERN, singletonGroups } from '../../services/sets/programGroups';
import { integerColumnError } from './validateLiftImport';

export interface ProgramSpecImportValidationResult {
  valid: LiftingProgramSpec[];
  errors: ImportError[];
}

const isNum = (v: unknown): v is number => typeof v === 'number' && !isNaN(v);

/**
 * The column a last-set problem is in (#1740), by its key in `LIFTING_PROGRAM_SPEC_HEADER_MAP`:
 * `stages` is `lastSetStages`, the `Stages` column.
 */
const lastSetColumnKey = (field: string): string => `lastSet${field.charAt(0).toUpperCase()}${field.slice(1)}`;

/** The numeric fields stored in integer columns. `week` is checked against 1 to 3 instead. */
const INTEGER_FIELDS = [
  ['offset', 'offset-invalid', 'Offset'],
  ['order', 'order-invalid', 'Order'],
  ['sets', 'sets-invalid', 'Sets'],
  ['reps', 'reps-invalid', 'Reps'],
] as const satisfies ReadonlyArray<readonly [keyof LiftingProgramSpec, ImportError['code'], string]>;

/**
 * Validates parsed program-spec rows, collecting all errors. Row numbers are
 * 1-based and exclude the CSV header row.
 *
 * Rules: `week` ∈ {1,2,3}; `offset`, `increment`, `order`, `sets`, `reps`,
 * `wtDecrementPct` numeric, and `offset`, `order`, `sets`, `reps` whole numbers an integer
 * column holds; `lift` non-empty; `weekType` (when present) ∈
 * {training, test, deload}; `group` (when set) one letter, `A` to `Z`, shared with at least one
 * other row of its day (#1739); the last-set cells a whole plan or all blank (#1740).
 */
export function validateProgramSpecImport(
  rows: LiftingProgramSpec[],
): ProgramSpecImportValidationResult {
  const errors: ImportError[] = [];
  // The positions of the rows with an error.
  const failed = new Set<number>();

  rows.forEach((r, i) => {
    const row = i + 1;
    const rowErrors: ImportError[] = [];

    if (r.week !== 1 && r.week !== 2 && r.week !== 3)
      rowErrors.push({ row, field: 'week', code: 'week-invalid', message: 'Week must be 1, 2, or 3' });
    if (!isNum(r.offset)) rowErrors.push({ row, field: 'offset', code: 'offset-invalid', message: 'Offset is not a number' });
    if (!String(r.lift ?? '').trim())
      rowErrors.push({ row, field: IMPORT_ERROR_FIELD_LIFT, code: 'lift-empty', message: 'lift is empty' });
    if (!isNum(r.increment)) rowErrors.push({ row, field: 'increment', code: 'increment-invalid', message: 'Increment is not a number' });
    if (!isNum(r.order)) rowErrors.push({ row, field: 'order', code: 'order-invalid', message: 'Order is not a number' });
    if (!isNum(r.sets)) rowErrors.push({ row, field: 'sets', code: 'sets-invalid', message: 'Sets is not a number' });
    if (!isNum(r.reps)) rowErrors.push({ row, field: 'reps', code: 'reps-invalid', message: 'Reps is not a number' });
    // Offset, Order, Sets and Reps are integer columns (#1160). A non-number already failed above.
    for (const [field, code, label] of INTEGER_FIELDS) {
      const value = r[field];
      const error = isNum(value) ? integerColumnError(row, field, code, label, value) : null;
      if (error) rowErrors.push(error);
    }
    if (!isNum(r.wtDecrementPct) && r.weightPct !== undefined)
      rowErrors.push({
        row,
        field: 'weightPct',
        code: 'wt-decrement-pct-invalid',
        message: `Weight % "${r.weightPct}" must step evenly (like 1,.95,.9) to be read as one decrement`,
      });
    else if (!isNum(r.wtDecrementPct))
      rowErrors.push({ row, field: 'wtDecrementPct', code: 'wt-decrement-pct-invalid', message: 'WT Decrement % is not a number' });
    if (r.loadPct != null && !(isNum(r.loadPct) && r.loadPct >= LOAD_PCT_MIN && r.loadPct <= LOAD_PCT_MAX))
      rowErrors.push({ row, field: 'loadPct', code: 'load-pct-invalid', message: 'Load % must be from 0.01 to 1 (1% to 100%), or blank' });
    if (r.holdsMax != null && typeof r.holdsMax !== 'boolean')
      rowErrors.push({ row, field: 'holdsMax', code: 'holds-max-invalid', message: 'Holds Max? must be TRUE, FALSE, or blank' });
    if (r.weekType !== undefined && !['training', 'test', 'deload'].includes(r.weekType))
      rowErrors.push({ row, field: 'weekType', code: 'week-type-invalid', message: 'Week Type must be training, test, or deload' });
    if (r.group != null && !PROGRAM_GROUP_PATTERN.test(r.group))
      rowErrors.push({ row, field: 'group', code: 'group-invalid', message: 'Group must be one letter, A to Z, or blank' });
    // The last-set plan (#1740): the parser's problem with the row's cells, or the plan's own.
    const lastSetProblem = r.lastSetProblem ?? (r.lastSet != null ? lastSetPlanProblem(r.lastSet) : undefined);
    if (lastSetProblem)
      rowErrors.push({ row, field: lastSetColumnKey(lastSetProblem.field), code: 'last-set-invalid', message: lastSetProblem.message });

    if (rowErrors.length > 0) {
      errors.push(...rowErrors);
      failed.add(i);
    }
  });

  // A group needs two rows on its day (#1739). A row already in error isn't reported again.
  for (const { index, message } of singletonGroups(rows)) {
    if (failed.has(index)) continue;
    errors.push({ row: index + 1, field: 'group', code: 'group-too-small', message });
    failed.add(index);
  }

  return { valid: rows.filter((_, i) => !failed.has(i)), errors };
}
