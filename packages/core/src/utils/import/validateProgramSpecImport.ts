import type { ImportError } from '@lifting-logbook/types';
import { MAX_SET_MODIFICATIONS, IMPORT_ERROR_FIELD_LIFT, LOAD_PCT_MAX, LOAD_PCT_MIN } from '@lifting-logbook/types/values';
import { LiftingProgramSpec } from '../../models';
import { LAST_SET_COLUMN_KEYS } from '../../constants/schema';
import { lastSetRowProblem } from '../../services/sets/lastSetPlan';
import { groupTimingConflicts } from '../../services/sets/groupTiming';
import { formatWarmUpBasis } from '../../services/sets/warmUp';
import { PROGRAM_GROUP_PATTERN, singletonGroups } from '../../services/sets/programGroups';
import { integerColumnError, modificationsLimitError } from './validateLiftImport';

/** The most reps a per-set target may ask for (#1819), as the custom-program API allows. */
const SET_REPS_MAX = 20;

export interface ProgramSpecImportValidationResult {
  valid: LiftingProgramSpec[];
  errors: ImportError[];
}

const isNum = (v: unknown): v is number => typeof v === 'number' && !isNaN(v);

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
 * other row of its day (#1739); `groupTiming` (when set) a timing in bounds on a row in a group,
 * the same on every row of its group (#2064); the last-set cells a whole plan or all blank (#1740);
 * `warmUpPct` a warm-up core parseWarmUp reads, and `warmUpBasis` a basis, the same on every row
 * (#2697).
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
    if (r.ascending != null && typeof r.ascending !== 'boolean')
      rowErrors.push({ row, field: 'ascending', code: 'ascending-invalid', message: 'Ascending? must be TRUE, FALSE, or blank' });
    // One whole-number target from 1 to 20 per working set (#1819), the range the program editor's
    // API accepts, so an imported program can still be saved from the editor.
    if (
      r.setReps != null &&
      (r.setReps.length !== r.sets ||
        !r.setReps.every((n) => Number.isInteger(n) && n >= 1 && n <= SET_REPS_MAX))
    )
      rowErrors.push({
        row,
        field: 'setReps',
        code: 'set-reps-invalid',
        message: `Set Reps must give ${isNum(r.sets) ? r.sets : 'one'} whole number${r.sets === 1 ? '' : 's'} from 1 to ${SET_REPS_MAX}, one per set, separated by commas, or be blank`,
      });
    if (r.weekType !== undefined && !['training', 'test', 'deload'].includes(r.weekType))
      rowErrors.push({ row, field: 'weekType', code: 'week-type-invalid', message: 'Week Type must be training, test, or deload' });
    if (r.group != null && !PROGRAM_GROUP_PATTERN.test(r.group))
      rowErrors.push({ row, field: 'group', code: 'group-invalid', message: 'Group must be one letter, A to Z, or blank' });
    if (r.warmUpProblem !== undefined)
      rowErrors.push({ row, field: 'warmUpPct', code: 'warm-up-invalid', message: r.warmUpProblem });
    if (r.warmUpBasisProblem !== undefined)
      rowErrors.push({ row, field: 'warmUpBasis', code: 'warm-up-of-invalid', message: r.warmUpBasisProblem });
    if (r.groupTimingProblem !== undefined)
      rowErrors.push({ row, field: 'groupTiming', code: 'group-timing-invalid', message: r.groupTimingProblem });
    if ((r.modifications?.length ?? 0) > MAX_SET_MODIFICATIONS) rowErrors.push(modificationsLimitError(row));
    // The last-set plan (#1740): the parser's problem with the row's cells, or the row's own (a
    // complex row has none), named by its column's key.
    const lastSetProblem = r.lastSetProblem ?? lastSetRowProblem(String(r.lift ?? ''), r.lastSet);
    if (lastSetProblem)
      rowErrors.push({
        row,
        field: LAST_SET_COLUMN_KEYS[lastSetProblem.field],
        code: 'last-set-invalid',
        message: lastSetProblem.message,
      });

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

  // A timing on a row with no group, or one a group's rows disagree on (#2064), among the rows
  // still valid, so a timing already reported as unreadable isn't reported again as a mismatch.
  // A file with no `Group` column keeps each row's stored group, which only the check against the
  // stored rows can see, so its rows are left to that check.
  const checked = rows.flatMap((r, index) => (failed.has(index) || r.group === undefined ? [] : [{ ...r, index }]));
  for (const { index, code, message } of groupTimingConflicts(checked)) {
    const at = checked[index]?.index ?? index;
    errors.push({ row: at + 1, field: 'groupTiming', code, message });
    failed.add(at);
  }

  // One `Warm-Up Of` for the whole program (#2697): every row that gives one must give the first
  // one's. A file without the column keeps the stored value, which the check against the stored
  // rows sees.
  const firstBasis = rows.find((r, i) => !failed.has(i) && r.warmUpBasis != null)?.warmUpBasis;
  rows.forEach((r, i) => {
    if (failed.has(i) || r.warmUpBasis == null || r.warmUpBasis === firstBasis) return;
    errors.push({
      row: i + 1,
      field: 'warmUpBasis',
      code: 'warm-up-of-mismatch',
      message: `Warm-Up Of must be the same on every row: this row says ${formatWarmUpBasis(r.warmUpBasis)}, an earlier row ${formatWarmUpBasis(firstBasis)}`,
    });
    failed.add(i);
  });

  return { valid: rows.filter((_, i) => !failed.has(i)), errors };
}
