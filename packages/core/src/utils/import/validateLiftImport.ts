import { toIsoDate } from '../dates';
import type {
  ImportError,
} from '@lifting-logbook/types';
import {
  IMPORT_ERROR_FIELD_LIFT,
  MACROCYCLE_STATUSES,
  MAX_SET_MODIFICATIONS,
  SET_STRUCTURE_LIMITS,
  SET_STYLES,
} from '@lifting-logbook/types/values';
import { LiftRecord } from '../../models';
import { setStructureProblem } from '../../services/sets/setStages';
import type { AssignBlankField, ParsedLiftRecord } from '../parser/parseLiftRecords';

/**
 * The highest macrocycle number a file may carry: the bound `POST lift-records` already
 * applies. A file's number only groups its rows and is never stored (#1199): each group joins a
 * stored macrocycle or forms one numbered past them. The bound stays so a number far out of range
 * (a date or a weight in the wrong column) gets a row error naming it, the same one either path
 * gives. The lowest is 0, not the 1 a live
 * macrocycle starts at: spreadsheet exports number a first cycle 0
 * (`packages/core/tests/fixtures/lift_records.csv`).
 */
export const MAX_FILE_MACROCYCLE_NUM = 1000;

/** The row error for a file macrocycle number outside 0 to {@link MAX_FILE_MACROCYCLE_NUM}, or null. */
export function fileMacrocycleNumError(row: number, macrocycleNum: number): ImportError | null {
  if (isNaN(macrocycleNum)) return null;
  if (Number.isInteger(macrocycleNum) && macrocycleNum >= 0 && macrocycleNum <= MAX_FILE_MACROCYCLE_NUM) return null;
  return {
    row,
    field: 'macrocycleNum',
    code: 'macrocycle-num-invalid',
    message: `Macrocycle # must be a whole number from 0 to ${MAX_FILE_MACROCYCLE_NUM}`,
  };
}

/** The bounds of a Postgres `integer` column, which Prisma's `Int` maps to. */
const INT_COLUMN_MIN = -(2 ** 31);
const INT_COLUMN_MAX = 2 ** 31 - 1;

/**
 * The row error for a number bound for an integer column that the column can't hold, or null.
 * NaN is left to the caller's "is not a number" check. Without this a fraction passed the dry
 * run and failed the whole commit at the write (#1160).
 */
export function integerColumnError(
  row: number,
  field: string,
  code: ImportError['code'],
  label: string,
  value: number,
): ImportError | null {
  if (isNaN(value) || (Number.isInteger(value) && value >= INT_COLUMN_MIN && value <= INT_COLUMN_MAX)) return null;
  const message = Number.isInteger(value) ? `${label} is too large` : `${label} must be a whole number`;
  return { row, field, code, message };
}

/** The row errors for a lift record's Workout #, Set # and Reps that their integer columns can't hold. */
export function liftRecordIntegerErrors(r: ParsedLiftRecord, row: number): ImportError[] {
  return [
    integerColumnError(row, 'workoutNum', 'workout-num-invalid', 'Workout #', r.workoutNum),
    integerColumnError(row, 'setNum', 'set-num-invalid', 'Set #', r.setNum),
    integerColumnError(row, 'reps', 'reps-invalid', 'Reps', r.reps),
  ].filter((e): e is ImportError => e !== null);
}

export interface LiftImportValidationResult {
  /** Records that passed all validation checks, with each lift resolved to the value slotMap holds for it. */
  valid: LiftRecord[];
  /** All errors encountered across all rows. */
  errors: ImportError[];
  /** With {@link LiftImportOptions.assign}, the rows with no date, left out unchecked. Otherwise empty. */
  undated: LiftRecord[];
}

/** How a lift-records file is validated. */
export interface LiftImportOptions {
  /**
   * The file goes through the Assign step (#1253), which groups rows into macrocycles from their
   * dates (proposal decisions 9 and 16). A missing macrocycle or workout number isn't an error,
   * and a row with no date is left out and counted rather than failing the file.
   */
  assign?: boolean;
  /** The day the import runs: a row dated after it is an error. Defaults to now. */
  importDate?: Date;
}

/** The first day a lift record may carry: the day after Unix time 0, a spreadsheet's blank-date artefact (#1316). */
const EARLIEST_LIFT_DATE_MS = Date.UTC(1970, 0, 2);

/**
 * The row error for a date on or before 1970-01-01 or after the import date's UTC day, or null.
 * Lift record dates are UTC midnight of the day the file names.
 */
export function liftDateRangeError(row: number, date: Date, importDate: Date): ImportError | null {
  const latest = Date.UTC(importDate.getUTCFullYear(), importDate.getUTCMonth(), importDate.getUTCDate());
  const t = date.getTime();
  if (t >= EARLIEST_LIFT_DATE_MS && t < latest + 24 * 60 * 60 * 1000) return null;
  return {
    row,
    field: 'date',
    code: 'date-invalid',
    message: `Date ${toIsoDate(date)} must be after 1970-01-01 and no later than ${toIsoDate(new Date(latest))}`,
  };
}

/**
 * With {@link LiftImportOptions.assign}, whether the file left this field blank: the Assign
 * step reads it as "not given". A cell that isn't blank but can't be read is still an error.
 */
export function assignBlank(r: ParsedLiftRecord, field: AssignBlankField, options: LiftImportOptions): boolean {
  return options.assign === true && (r.blankFields?.includes(field) ?? false);
}

/**
 * Row errors for an exported file's `Occurrence` and `Status` cells (#1254, decision 22), as the
 * assign parse reads them: an occurrence must be a whole number from 0, and a status one of the
 * macrocycle statuses. Also a `Round` beside a `Complex` (#1494), which any file may carry: a whole
 * number from 1 that fits the database column. And a `Holds Max?` cell (#1578), which any file may
 * carry: TRUE, FALSE, or blank. And a `Logged Body Weight` cell (#1643), which any file may carry:
 * a number from 0, as the logger may send. Absent cells are fine. The commit and the Review
 * preview both call this, so a row the commit would reject is flagged at Review (#1402).
 */
/** The row error for a `Modifications` cell with more ids than the API allows a set or slot (#1931). */
export function modificationsLimitError(row: number): ImportError {
  return {
    row,
    field: 'modifications',
    code: 'modifications-invalid',
    message: `Modifications must list at most ${MAX_SET_MODIFICATIONS} ids`,
  };
}

export function exportColumnErrors(r: ParsedLiftRecord, row: number): ImportError[] {
  const errors: ImportError[] = [];
  if (r.occurrence !== undefined && !(Number.isInteger(r.occurrence) && r.occurrence >= 0))
    errors.push({ row, field: 'occurrence', code: 'occurrence-invalid', message: 'Occurrence must be a whole number from 0' });
  if (r.status !== undefined && !(MACROCYCLE_STATUSES as readonly string[]).includes(r.status))
    errors.push({
      row,
      field: 'status',
      code: 'status-invalid',
      message: `Status must be one of ${MACROCYCLE_STATUSES.join(', ')}`,
    });
  if ((r.modifications?.length ?? 0) > MAX_SET_MODIFICATIONS)
    errors.push(modificationsLimitError(row));
  // A `Modification Amounts` cell (#2156): each amount a number from 0, on a modification the row lists.
  for (const [id, amount] of Object.entries(r.modificationAmounts ?? {})) {
    if (!Number.isFinite(amount) || amount < 0 || !(r.modifications ?? []).includes(id))
      errors.push({
        row,
        field: 'modifications',
        code: 'modifications-invalid',
        message: 'Modification Amounts must give each listed modification a number from 0, as id:amount',
      });
  }
  if (r.complexRound !== undefined && !(Number.isInteger(r.complexRound) && r.complexRound >= 1 && r.complexRound <= INT_COLUMN_MAX))
    errors.push({ row, field: 'complexRound', code: 'complex-round-invalid', message: 'Round must be a whole number from 1' });
  // The parser keeps a `Holds Max?` cell it can't read as text (#1578), worded as the spec's column.
  if (r.holdsMax !== undefined && typeof r.holdsMax !== 'boolean')
    errors.push({ row, field: 'holdsMax', code: 'holds-max-invalid', message: 'Holds Max? must be TRUE, FALSE, or blank' });
  if (r.loggedBodyWeight !== undefined && !(Number.isFinite(r.loggedBodyWeight) && r.loggedBodyWeight >= 0))
    errors.push({
      row,
      field: 'loggedBodyWeight',
      code: 'logged-body-weight-invalid',
      message: 'Logged Body Weight must be a number from 0, or blank',
    });
  // A group label and a set's stages (#1738), which any file may carry. The parser keeps a cell it
  // can't read as its text, so a string here is one to reject.
  if (r.setGroup !== undefined && r.setGroup.length > SET_STRUCTURE_LIMITS.MAX_GROUP_LENGTH)
    errors.push({
      row,
      field: 'setGroup',
      code: 'set-group-invalid',
      message: `Group must be at most ${SET_STRUCTURE_LIMITS.MAX_GROUP_LENGTH} characters`,
    });
  if (r.setStyle !== undefined && !(SET_STYLES as readonly string[]).includes(r.setStyle))
    errors.push({ row, field: 'setStyle', code: 'set-style-invalid', message: 'Set Style must be drop, rest-pause, or blank' });
  else if (r.stages !== undefined && !Array.isArray(r.stages))
    errors.push({
      row,
      field: 'stages',
      code: 'stages-invalid',
      message: 'Stages must list weight x reps, separated by ";", with a rest as @15s (e.g. 185x3@15s; 185x2@15s)',
    });
  else {
    const problem = setStructureProblem(r);
    if (problem)
      errors.push({
        row,
        field: problem.field,
        code: problem.field === 'setGroup' ? 'set-group-invalid' : 'stages-invalid',
        message: problem.message,
      });
  }
  return errors;
}

/**
 * Validates an array of parsed LiftRecord rows against the provided slot map and
 * collects all errors before returning (all-or-nothing semantics).
 *
 * Row numbers are 1-based and exclude the CSV header row.
 *
 * When a row is valid, its `lift` field is resolved via slotMap: from a CSV
 * abbreviation (e.g. "Bench P.") to the canonical lift ID (e.g. "bench-press").
 * Under buildImportSlotMap, a catalog lift outside DEFAULT_SLOT_MAP resolves to
 * its display name instead (issue #1116), and an alias stays as written (issue #947).
 */
export function validateLiftImport(
  records: ParsedLiftRecord[],
  slotMap: Readonly<Record<string, string>>,
  options: LiftImportOptions = {},
): LiftImportValidationResult {
  const valid: LiftRecord[] = [];
  const errors: ImportError[] = [];
  const undated: LiftRecord[] = [];
  const importDate = options.importDate ?? new Date();

  records.forEach((r, i) => {
    const row = i + 1;
    const rowErrors: ImportError[] = [];

    if (assignBlank(r, 'date', options)) {
      undated.push(r);
      return;
    }
    if (isNaN(r.macrocycleNum) && !assignBlank(r, 'macrocycleNum', options))
      rowErrors.push({ row, field: 'macrocycleNum', code: 'macrocycle-num-invalid', message: 'Macrocycle # is not a number' });
    const outOfRange = fileMacrocycleNumError(row, r.macrocycleNum);
    if (outOfRange) rowErrors.push(outOfRange);
    if (isNaN(r.workoutNum) && !assignBlank(r, 'workoutNum', options))
      rowErrors.push({ row, field: 'workoutNum', code: 'workout-num-invalid', message: 'Workout # is not a number' });
    if (isNaN(r.setNum))
      rowErrors.push({ row, field: 'setNum', code: 'set-num-invalid', message: 'Set # is not a number' });
    if (isNaN(r.weight))
      rowErrors.push({ row, field: 'weight', code: 'weight-invalid', message: 'Weight is not a number' });
    if (isNaN(r.reps))
      rowErrors.push({ row, field: 'reps', code: 'reps-invalid', message: 'Reps is not a number' });
    rowErrors.push(...liftRecordIntegerErrors(r, row));
    if (!r.date || isNaN(r.date.getTime()))
      rowErrors.push({ row, field: 'date', code: 'date-invalid', message: 'date is invalid' });
    else {
      const outOfDateRange = liftDateRangeError(row, r.date, importDate);
      if (outOfDateRange) rowErrors.push(outOfDateRange);
    }
    rowErrors.push(...exportColumnErrors(r, row));

    // String(r.lift ?? ''), not a bare `as unknown as string` cast: r.lift is
    // genuinely `undefined` whenever the uploaded table has no column mapped
    // to `lift` (tableToObjects only assigns keys for headers actually
    // present), and this file's own MAP_COLUMNS step exists precisely to let
    // a user fix a differently-named exercise column — a `.trim()` called
    // directly on that `undefined` throws a TypeError instead of falling
    // through to the blank-lift branch below, turning exactly the recoverable
    // case this validator is supposed to handle into an unhandled 500 (#911
    // review, fourth pass — a regression in the third pass's own trim-for-
    // parity fix, which is otherwise correct: trimmed for parity with
    // validateTrainingMaxImport/validateStrengthGoalImport, both of which
    // already use this exact `String(... ?? '').trim()` form).
    const liftStr = String(r.lift ?? '').trim();
    if (!liftStr) {
      // Distinct from the "unrecognized name" case below — interpolating
      // liftStr here would render as `'undefined' isn't a recognized
      // exercise` for a blank cell or a missing Lift column, telling the user
      // to map/create an exercise literally named "undefined" (#911 review,
      // second pass). A missing column produces this on every row, so the
      // wrong message would be the dominant experience for that failure mode.
      // code: `lift-empty` (not `unrecognized-lift`) — same code as the "lift is
      // empty" case in the other three validators (#913): this is a missing
      // value, not an unrecognized one.
      rowErrors.push({
        row,
        field: IMPORT_ERROR_FIELD_LIFT,
        code: 'lift-empty',
        message: 'Row has no lift name — check that your file has a "Lift" column.',
      });
    } else if (!Object.prototype.hasOwnProperty.call(slotMap, liftStr)) {
      // Object.prototype.hasOwnProperty.call, not the `in` operator: `in`
      // walks the prototype chain, so a lift string of
      // "toString"/"constructor"/"__proto__"/etc. would otherwise resolve to
      // an inherited Object.prototype member instead of failing like any
      // other unrecognized name (issue #911 review — slotMap's keys are
      // partially user-controlled via custom lift names since
      // buildEffectiveSlotMap). Object.hasOwn is the modern spelling of this
      // same check but needs an ES2022+ lib target this package doesn't configure.
      //
      // Kept UI/route-agnostic (no mention of a specific screen or wizard) —
      // this message is surfaced verbatim by more than one caller, including
      // at least one with no interactive remap capability of its own (issue #911).
      rowErrors.push({
        row,
        field: IMPORT_ERROR_FIELD_LIFT,
        code: 'unrecognized-lift',
        message: `'${liftStr}' isn't a recognized lift. Map it to an existing lift or create a new one before importing.`,
      });
    }

    if (rowErrors.length > 0) {
      errors.push(...rowErrors);
    } else {
      valid.push({ ...r, lift: slotMap[liftStr]! as LiftRecord['lift'] });
    }
  });

  return { valid, errors, undated };
}
