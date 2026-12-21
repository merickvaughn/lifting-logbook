import type { ImportError, ImportKind, ImportRejectionBody } from '@lifting-logbook/types';
import { IMPORT_ERROR_FIELD_LIFT } from '@lifting-logbook/types/values';
import {
  LiftRecord,
  LiftingProgramSpec,
  TrainingMax,
  StrengthGoalEntry,
  splitLiftRecordsByDestination,
  validateLiftImport,
  validateTrainingMaxImport,
  validateStrengthGoalImport,
  liftRecordNaturalKey,
  programSpecNaturalKey,
  complexImportKey,
  type ComplexImportRow,
  savedGroupImportKey,
  dayGroupImportKey,
  type DayGroupImportRow,
  type ValidEquipmentRow,
  type SavedGroupImportRow,
  type CustomLiftImportRow,
  parseLiftRecords,
  importErrorList,
} from '@lifting-logbook/core';
import type { LiftImportOptions, SpreadsheetCell } from '@lifting-logbook/core';
import { RepositoryBundle } from '../../ports/factory';
import { keepSetModifications } from '../../lifts/lift-modification.util';
import { MAX_IMPORT_ROWS } from '../import-file.util';
import { customLiftImportKey } from '../custom-lift-import';
import { equipmentImportKey } from '../equipment-import';
import { IMPORT_HANDLERS } from '../import-handlers';
import { effectiveSlotMapFor } from '../effective-slot-map.util';
import { storedGroupErrors } from '../../custom-programs/custom-program-rows';
import {
  LiftNameContext,
  isLiftNameKind,
  liftNameContext,
  liftOf,
  mappedGoalClashes,
  unknownLiftErrors,
  withAliasedProgramLifts,
  withLiftNames,
} from '../unknown-lifts';

/**
 * A file the import refuses as it stands: a 400 whose body is exactly {@link body}, a `message`
 * and, for a validation failure, the rows' `errors`. Unlike a `RequestError` it carries no
 * `statusCode` or `error`, as the `BadRequestException` it replaced didn't (#1665). The app-wide
 * `ImportErrorFilter` sends it; `isClientError` doesn't count it, so a catch site that asks that
 * must test for this class too.
 */
export class ImportFileRejectedError extends Error {
  override readonly name = 'ImportFileRejectedError';
  /** The errors are cut to `IMPORT_LIST_LIMIT`, with their total and codes (#928). */
  readonly body: ImportRejectionBody;

  constructor({ message, errors }: { message: string; errors?: readonly ImportError[] }) {
    super(message);
    this.body = errors ? { message, ...importErrorList(errors) } : { message };
  }
}

/**
 * The rows a commit writes: to its destination, and 1RM rows split off to training maxes.
 * `undated`: with `assign`, how many rows were left out for a blank date (#1253).
 * `droppedModifications`: with `assign`, how many modification ids an export named that the
 * account doesn't have, dropped from their sets (#1308).
 */
export type CommitRows = { rows: unknown[]; splitMaxes: TrainingMax[]; undated: number; droppedModifications: number };

/** Review's edits to a file's rows, which a commit, a dry run and Assign all apply. */
export interface RowChoices {
  excludeKeys: Set<string>;
  liftOverrides: Record<string, string>;
  splitDest: boolean;
}

export type ResolveRowsOptions = LiftImportOptions & {
  readBlanks?: boolean;
  /** The program imported into, whose stored spec a program-spec file's names resolve against. */
  program?: string;
  /** Review's lift for each name a program-spec, complexes or goal file uses that the account doesn't know (#1575). */
  reviewLiftNames?: Record<string, string>;
};

/**
 * Re-parses the file and applies the user's choices, giving the rows a commit writes
 * ({@link ImportFileRejectedError} on validation errors). The commit and the dry run both start
 * here, so the dry run's counts describe the same rows (#1123). So does `mode=assign` (#1253), with
 * `assign`: a lift-records file needn't number its macrocycles or workouts, and its rows
 * with a blank date are left out and counted in `undated`. `readBlanks` parses blank
 * numbers as `assign` does but still validates strictly, so a blank is an error, not 0.
 */
export async function resolveImportRows(
  destination: ImportKind,
  table: SpreadsheetCell[][],
  repos: RepositoryBundle,
  { excludeKeys, liftOverrides, splitDest }: RowChoices,
  options: ResolveRowsOptions = {},
): Promise<CommitRows> {
  // Parse before any transforms: liftOverrides must remap before strict validation
  // because the strict validator rejects unknown-lift rows outright.
  const handler = IMPORT_HANDLERS[destination]!;
  const assign = options.assign === true && destination === 'lift-records';
  const readBlanks = (assign || options.readBlanks === true) && destination === 'lift-records';
  let parsed: unknown[];
  try {
    parsed = readBlanks ? parseLiftRecords(table, { assign: true }) : handler.parse(table);
  } catch (err) {
    throw new ImportFileRejectedError({ message: `Could not parse file: ${(err as Error).message}` });
  }
  if (parsed.length > MAX_IMPORT_ROWS) {
    throw new ImportFileRejectedError({
      message: `Import exceeds the ${MAX_IMPORT_ROWS.toLocaleString()}-row limit. Split the file into smaller batches.`,
    });
  }

  // Apply lift overrides BEFORE strict validation so remapped names pass the slot map check.
  // Must run before the row exclusion filter below: both key off
  // the row's position in `parsed` as originally parsed (1-based), and
  // .filter() (unlike this .map()) changes array length/indices — reversing
  // the order would silently apply row N's override to whatever shifted
  // into row N's old position after an earlier row was removed.
  if (destination === 'lift-records' || destination === 'strength-goals') {
    parsed = withLiftOverrides(parsed as (LiftRecord | StrengthGoalEntry)[], liftOverrides);
  }
  // What the lift names resolve against, read once for the request (#1575).
  const nameKind = isLiftNameKind(destination) ? destination : undefined;
  let context: Promise<LiftNameContext> | undefined;
  const contextFor = (): Promise<LiftNameContext> => {
    if (nameKind === undefined || options.program === undefined) {
      throw new Error(`resolveImportRows resolves ${destination} lift names only with a lift-name kind and its program`);
    }
    return (context ??= liftNameContext(nameKind, repos, options.program));
  };
  let slotMap: Promise<Readonly<Record<string, string>>> | undefined;
  const slotMapOf = () => (slotMap ??= nameKind ? contextFor().then((c) => c.slotMap) : effectiveSlotMapFor(repos));
  if (destination === 'strength-goals') {
    const overrideErrors = unrecognizedGoalOverrides(liftOverrides, await slotMapOf());
    if (overrideErrors.length > 0) {
      throw new ImportFileRejectedError({ message: 'Validation failed', errors: overrideErrors });
    }
  }
  // Review's lift for each name the account doesn't know, by spelling (#1575). Positional like
  // the overrides above, so it too runs before exclusions.
  const reviewLiftNames = options.reviewLiftNames ?? {};
  // How the file wrote each row's lift, and whether Review mapped it, for the goal clash check
  // below. The exclusion filter keeps them in step with `parsed`.
  let spellings: string[] = [];
  let mapped: boolean[] = [];
  if (nameKind && Object.keys(reviewLiftNames).length > 0) {
    spellings = (parsed as { lift?: unknown }[]).map(liftOf);
    const named = withLiftNames(parsed as { lift: unknown }[], reviewLiftNames, nameKind, await contextFor());
    if (named.errors.length > 0) {
      throw new ImportFileRejectedError({ message: 'Validation failed', errors: named.errors });
    }
    parsed = named.rows;
    mapped = named.mapped;
  }

  // A tab opened before #1123 sends an ambiguous OR incomplete lift-records
  // row's excludeKeys entry as `__ambiguous_<rowIndex>` / `__incomplete_<rowIndex>`
  // (buildImportPreview.ts) — never a natural key, so the
  // natural-key excludeKeys filter further below can't match either
  // (issue #915, fully resolved here — both statuses share the identical
  // failure mode: no other in-wizard repair path, and an excluded row that
  // still reached strict validation used to fail the WHOLE commit).
  //
  // `__row_<rowIndex>` is what the wizard sends now, for any row: two rows can
  // share a natural key, and excluding one must leave the other (#1123). It
  // applies to every destination whose preview gives its rows a rowIndex.
  //
  // Filtering also shortens `parsed`, which would otherwise mis-number
  // every subsequent row's validation-error `row` field —
  // validateLiftImport's row numbers are purely positional. `survivingRowOriginalIndexes`
  // records each kept row's original 1-based position before filtering;
  // errors are remapped back to it after validation runs, so a failed
  // commit still points at the right CSV line.
  let survivingRowOriginalIndexes: number[] | null = null;
  if (excludeKeys.size > 0) {
    const excludedRowIndexes = new Set(
      [...excludeKeys]
        .map((k) => /^__(?:ambiguous|incomplete|row)_(\d+)$/.exec(k)?.[1])
        .filter((s): s is string => s !== undefined)
        .map(Number),
    );
    if (excludedRowIndexes.size > 0) {
      const kept: unknown[] = [];
      const originalIndexes: number[] = [];
      parsed.forEach((r, i) => {
        const originalRowIndex = i + 1;
        if (excludedRowIndexes.has(originalRowIndex)) return;
        kept.push(r);
        originalIndexes.push(originalRowIndex);
      });
      const surviving = (_: unknown, i: number) => !excludedRowIndexes.has(i + 1);
      parsed = kept;
      spellings = spellings.filter(surviving);
      mapped = mapped.filter(surviving);
      survivingRowOriginalIndexes = originalIndexes;
    }
  }

  // Strict validation (with overrides applied). Lift-records, training-maxes, and
  // strength-goals each get a custom-lift-aware slot map built fresh per request
  // (#911, extended to the latter two by #914), special-cased here rather than
  // threading extra context through the generic ImportHandler.validate signature —
  // matching this function's other per-destination special cases below (excludeKeys
  // filtering, splitDest partitioning). liftRecordsHandler.validate /
  // trainingMaxesHandler.validate / strengthGoalsHandler.validate (import-handlers.ts)
  // are unreachable for their destinations as a result, but stay in place (throwing
  // unconditionally) to satisfy the ImportHandler<T> interface program-spec still uses.
  let rawValid: unknown[];
  let errors: ImportError[];
  let undated = 0;
  if (destination === 'lift-records') {
    const result = validateLiftImport(parsed as LiftRecord[], await slotMapOf(), {
      assign,
      ...(options.importDate ? { importDate: options.importDate } : {}),
    });
    ({ valid: rawValid, errors } = result);
    undated = result.undated.length;
  } else if (destination === 'training-maxes') {
    ({ valid: rawValid, errors } = validateTrainingMaxImport(parsed as TrainingMax[], await slotMapOf()));
  } else if (destination === 'strength-goals') {
    ({ valid: rawValid, errors } = validateStrengthGoalImport(parsed as StrengthGoalEntry[], await slotMapOf()));
  } else {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- Handler signatures are generic across four types; type narrowing from destination covers safety
    ({ valid: rawValid, errors } = handler.validate(parsed as any));
  }
  // A program row or goal naming no lift isn't stored as written (#1575): Review maps or excludes
  // it. A complex naming one is skipped with its reason instead, as before (#1514).
  if (destination === 'program-spec' || destination === 'strength-goals') {
    const unknown = unknownLiftErrors(destination, parsed as { lift?: unknown }[], await contextFor());
    if (unknown.length > 0) errors = [...errors, ...unknown].sort((a, b) => a.row - b.row);
  }
  // With no other errors, every surviving goal is valid, so `rawValid` lines up with `spellings`.
  if (destination === 'strength-goals' && errors.length === 0 && mapped.includes(true)) {
    if (rawValid.length !== spellings.length) throw new Error('Goal validation dropped a row it reported no error for');
    errors = mappedGoalClashes(rawValid as StrengthGoalEntry[], spellings, mapped);
  }
  if (errors.length > 0) {
    const originalIndexes = survivingRowOriginalIndexes;
    throw new ImportFileRejectedError({
      message: 'Validation failed',
      errors: originalIndexes
        ? errors.map((e) => ({ ...e, row: originalIndexes[e.row - 1] ?? e.row }))
        : errors,
    });
  }
  let valid: unknown[] = rawValid;
  // A program row named by one of the lifter's aliases is stored as that lift (#1575), before the
  // key filter below, as the preview's keys have it.
  if (destination === 'program-spec') {
    const specRows = withAliasedProgramLifts(valid as LiftingProgramSpec[], await contextFor());
    // As the preview reports, so the dry run (and the commit, before it writes) refuses a group
    // the file would leave with one stored row (#1739). Every row survived validation, so a
    // row's position maps back as a validation error's does.
    if (options.program !== undefined) {
      const groupErrors = storedGroupErrors(await repos.liftingProgramSpec.getProgramSpec(options.program), specRows);
      if (groupErrors.length > 0) {
        const originalIndexes = survivingRowOriginalIndexes;
        throw new ImportFileRejectedError({
          message: 'Validation failed',
          errors: originalIndexes
            ? groupErrors.map((e) => ({ ...e, row: originalIndexes[e.row - 1] ?? e.row }))
            : groupErrors,
        });
      }
    }
    valid = specRows;
  }

  // Filter excluded keys. A complexes delta has no `rowIndex`, so the wizard always excludes
  // a complex by this key (#1514). For the other kinds, only a tab opened before #1123 sends one.
  if (excludeKeys.size > 0) {
    if (destination === 'lift-records') {
      valid = (valid as LiftRecord[]).filter((r) => !excludeKeys.has(liftRecordNaturalKey(r)));
    } else if (destination === 'program-spec') {
      valid = (valid as LiftingProgramSpec[]).filter((r) => !excludeKeys.has(programSpecNaturalKey(r)));
    } else if (destination === 'complexes') {
      valid = (valid as ComplexImportRow[]).filter((r) => !excludeKeys.has(complexImportKey(r.complex)));
    } else if (destination === 'groups') {
      valid = (valid as SavedGroupImportRow[]).filter((r) => !excludeKeys.has(savedGroupImportKey(r.group)));
    } else if (destination === 'day-groups') {
      // Keyed by its day and members as written, one delta per row (#1845).
      valid = (valid as DayGroupImportRow[]).filter((r) => !excludeKeys.has(dayGroupImportKey(r)));
    } else if (destination === 'equipment') {
      valid = (valid as ValidEquipmentRow[]).filter((r) => !excludeKeys.has(equipmentImportKey(r.item)));
    } else if (destination === 'custom-lifts') {
      // Keyed by name, as a complex is (#1531). Excluding the first of two names differing only in
      // case imports the second in its place, as for complexes.
      valid = (valid as CustomLiftImportRow[]).filter((r) => !excludeKeys.has(customLiftImportKey(r)));
    } else {
      // Training-max and strength-goal delta keys are the lift name.
      valid = (valid as (TrainingMax | StrengthGoalEntry)[]).filter((r) => !excludeKeys.has(r.lift));
    }
  }

  // An export's `Modifications` names ids. Any parse that read them, with or without a breakdown,
  // keeps only those a logged set could carry (decision 22, #1308).
  let droppedModifications = 0;
  if (destination === 'lift-records') {
    const kept = await keepSetModifications(repos, valid as LiftRecord[]);
    valid = kept.records;
    droppedModifications = kept.dropped;
  }

  // For splitDest, partition before committing to avoid double-writing 1RM rows as lift-records
  if (destination === 'lift-records' && splitDest) {
    const { liftRecords, trainingMaxes } = splitLiftRecordsByDestination(valid as LiftRecord[]);
    return { rows: liftRecords, splitMaxes: trainingMaxes, undated, droppedModifications };
  }
  return { rows: valid, splitMaxes: [], undated, droppedModifications };
}

/** Replaces the lift of each overridden row. `liftOverrides` keys are 1-based positions in `rows`. */
export function withLiftOverrides<R extends { lift: unknown }>(rows: R[], liftOverrides: Record<string, string>): R[] {
  return rows.map((r, i) => {
    const canonical = liftOverrides[String(i + 1)];
    return canonical ? { ...r, lift: canonical } : r;
  });
}

/**
 * Overrides naming no known lift. A goal row's own lift may be free text, but an override is a
 * lift the user picked, so one that's gone was deleted after the Keep. Stored, its goal would sit
 * under an id nothing resolves (#1169). `row` is the row's position before any exclusions.
 */
export function unrecognizedGoalOverrides(
  liftOverrides: Record<string, string>,
  slotMap: Readonly<Record<string, string>>,
): ImportError[] {
  return Object.entries(liftOverrides)
    .filter(([, lift]) => !Object.prototype.hasOwnProperty.call(slotMap, lift))
    .map(([row]) => ({
      row: Number(row),
      field: IMPORT_ERROR_FIELD_LIFT,
      code: 'unrecognized-lift',
      message: "The custom lift chosen for this row no longer exists. Exclude the row, or go back and keep it as a new lift.",
    }));
}
