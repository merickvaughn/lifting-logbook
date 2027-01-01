import { ImportError, ImportKind, ImportPreviewResponse } from '@lifting-logbook/types';
import {
  LiftRecord,
  LiftingProgramSpec,
  TrainingMax,
  StrengthGoalEntry,
  classifyImport,
  fuzzyColumnMapper,
  applyColumnOverrides,
  splitLiftRecordsByDestination,
  validateLiftImportSoft,
  validateTrainingMaxImport,
  validateStrengthGoalImport,
  buildLiftRecordsPreviewSoft,
  buildTrainingMaxPreview,
  storedTrainingMaxLift,
  type StrengthGoalSpellingCollision,
  type TrainingMaxSpellingCollision,
  withImportProgram,
  parseLiftRecords,
  isLiftRecordExport,
  importErrorList,
} from '@lifting-logbook/core';
import type { SpreadsheetCell } from '@lifting-logbook/core';
import { RepositoryBundle } from '../../ports/factory';
import { MAX_IMPORT_ROWS, parseLiftOverrides } from '../import-file.util';
import { IMPORT_HANDLERS } from '../import-handlers';
import { assignImportDate } from '../import-assign';
import { liftNamesFor, effectiveSlotMapFor } from '../effective-slot-map.util';
import { liftNameContext, unknownLiftsOf, withAliasedProgramLifts } from '../unknown-lifts';
import { storedGroupErrors } from '../../custom-programs/custom-program-rows';
import { unrecognizedGoalOverrides, withLiftOverrides } from './import-rows';

export interface PreviewImportInput {
  program: string;
  /** The file's cells, header row first. */
  table: SpreadsheetCell[][];
  /** The kind the lifter picked, overriding the classifier's, or null. */
  destination: ImportKind | null;
  /** Review's column remapping, applied to `table` once the kind is known. */
  columnOverrides: Record<string, string> | null;
  /** Whether the Assign step is on (`IMPORT_ASSIGN_ENABLED`). */
  assignEnabled: boolean;
  /**
   * The `liftOverrides` form field as sent: Review's lift for each row, by 1-based position. Only
   * a strength-goal preview applies these (#1169), and the field is parsed only once the file has
   * a kind, so a malformed field on a file that can't be classified isn't a 400.
   */
  liftOverridesField: string | undefined;
  /** The lifter's day, `YYYY-MM-DD`, which bounds a lift record's date (#1427). */
  today: string | undefined;
}

/**
 * `mode=preview`: classifies the file and returns a per-kind before→after preview, without
 * writing (#477, #615). Its errors are cut to `IMPORT_LIST_LIMIT`, with their total and codes (#928).
 */
export async function previewImport(repos: RepositoryBundle, input: PreviewImportInput): Promise<ImportPreviewResponse> {
  const { errors, ...rest } = await previewFile(repos, input);
  return { ...rest, ...importErrorList(errors) };
}

/** A preview with every error, before {@link previewImport} cuts them. */
type UncutPreview = Omit<ImportPreviewResponse, 'errorTotal' | 'errorCodes'>;

async function previewFile(repos: RepositoryBundle, input: PreviewImportInput): Promise<UncutPreview> {
  const { program, assignEnabled } = input;
  let table = input.table;
  const classification = classifyImport(table);
  const destination = input.destination ?? classification.type;
  if (!destination) {
    return { classification, destination: null, columnMappings: null, preview: null, errors: [], assignEnabled };
  }

  if (input.columnOverrides) {
    table = applyColumnOverrides(table, input.columnOverrides, destination);
  }

  const assign = assignEnabled && destination === 'lift-records';
  const columnMappings = fuzzyColumnMapper(table[0] ?? [], destination, { assign });
  // Only a strength-goal preview applies these (#1169).
  const liftOverrides = parseLiftOverrides(input.liftOverridesField);

  // For lift-records, use soft validation so incomplete/ambiguous rows appear in REVIEW
  if (destination === 'lift-records') {
    return {
      ...(await previewLiftRecords(program, classification, destination, table, columnMappings, repos, {
        assign,
        importDate: assignImportDate(input.today),
      })),
      assignEnabled,
    };
  }

  const { errors, preview } = await previewRows(program, destination, table, repos, liftOverrides);
  return {
    classification,
    destination,
    columnMappings,
    preview: errors.length ? null : preview,
    errors,
    assignEnabled,
  };
}

/** Preview for lift-records using soft validation (includes incomplete/ambiguous rows). */
async function previewLiftRecords(
  program: string,
  classification: ReturnType<typeof classifyImport>,
  destination: ImportKind,
  table: SpreadsheetCell[][],
  columnMappings: ReturnType<typeof fuzzyColumnMapper>,
  repos: RepositoryBundle,
  { assign, importDate }: { assign: boolean; importDate: Date },
): Promise<UncutPreview> {
  let parsed: LiftRecord[];
  try {
    parsed = parseLiftRecords(table, { assign });
  } catch (err) {
    return {
      classification,
      destination,
      columnMappings,
      preview: null,
      errors: [{ row: 0, code: 'file-parse-failed', message: `Could not parse file: ${(err as Error).message}` }],
    };
  }
  if (parsed.length > MAX_IMPORT_ROWS) {
    return {
      classification,
      destination,
      columnMappings,
      preview: null,
      errors: [{ row: 0, code: 'row-limit-exceeded', message: `Import exceeds the ${MAX_IMPORT_ROWS.toLocaleString()}-row limit. Split the file into smaller batches.` }],
    };
  }

  // Custom lifts are folded into the slot map fresh per request (#911) so a row whose
  // raw text already matches an existing custom lift's name resolves immediately
  // instead of being flagged ambiguous.
  const softResult = validateLiftImportSoft(parsed, await effectiveSlotMapFor(repos), { assign, importDate });
  if (softResult.hardErrors.length) {
    return { classification, destination, columnMappings, preview: null, errors: softResult.hardErrors };
  }

  const validWithProgram = softResult.validRows.map(({ record }) => withImportProgram(record, program));
  const stored = await repos.liftRecord.findStoredSets(validWithProgram);
  const liftNames = await liftNamesFor(repos);
  const preview = buildLiftRecordsPreviewSoft(softResult, stored, liftNames);

  // Check for 1RM rows in the valid set. With the Assign step on, an export has none (decision 22).
  const exported = assign && isLiftRecordExport(table[0] ?? []);
  const { trainingMaxes: splitMaxes } = exported
    ? { trainingMaxes: [] }
    : splitLiftRecordsByDestination(validWithProgram);
  let split: ImportPreviewResponse['split'] | undefined;
  if (splitMaxes.length > 0) {
    const existingMaxes = await repos.trainingMax.getTrainingMaxes(program);
    split = {
      destination: 'training-maxes',
      preview: buildTrainingMaxPreview(splitMaxes, existingMaxes, liftNames),
    };
  }

  return {
    classification,
    destination,
    columnMappings,
    preview,
    errors: [],
    ...(split ? { split } : {}),
  };
}

/** Parse + validate for a destination, then build a before→after preview (no writes). */
async function previewRows(
  program: string,
  destination: ImportKind,
  table: SpreadsheetCell[][],
  repos: RepositoryBundle,
  liftOverrides: Record<string, string>,
): Promise<{ errors: ImportError[]; preview: ImportPreviewResponse['preview'] }> {
  // What a program spec's or goal file's lift names resolve against, read once (#1575). A
  // complexes or groups preview finds its own unknown lifts as it plans.
  const context =
    destination === 'program-spec' || destination === 'strength-goals'
      ? await liftNameContext(destination, repos, program)
      : undefined;
  const parsed = await parseAndValidate(destination, table, repos, liftOverrides, context?.slotMap);
  const { valid, errors, goalSpellingCollisions = [] } = parsed;
  let spellingCollisions = parsed.spellingCollisions ?? [];
  if (errors.length) return { errors, preview: null };
  const handler = IMPORT_HANDLERS[destination]!;
  const specRows =
    destination === 'program-spec' && context ? withAliasedProgramLifts(valid as LiftingProgramSpec[], context) : undefined;
  // A group the file would leave with one row among the program's stored rows, which the commit
  // refuses (#1739). `valid` is every parsed row here, so a row's position is its number.
  if (specRows) {
    const groupErrors = storedGroupErrors(await repos.liftingProgramSpec.getProgramSpec(program), specRows);
    if (groupErrors.length > 0) return { errors: groupErrors, preview: null };
  }
  const rows = specRows ?? valid;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- Handler signatures are generic across four types; type narrowing from destination covers safety
  const previewResult = await handler.preview(rows as any, program, repos);
  // Names Review maps to a lift, by spelling (#1575). `valid` is every parsed row here, since a
  // preview with errors is null, so a row's position is its delta's `rowIndex`.
  const unknownLifts =
    (destination === 'program-spec' || destination === 'strength-goals') && context
      ? unknownLiftsOf(destination, valid as { lift: string }[], previewResult.deltas, context)
      : [];
  const withUnknown = unknownLifts.length > 0 ? { ...previewResult, unknownLifts } : previewResult;
  if (spellingCollisions.length === 0 && goalSpellingCollisions.length === 0) {
    return { errors, preview: withUnknown };
  }

  const liftNames = await liftNamesFor(repos);
  // Each row names the max it writes, as the preview's deltas do (#3303), so Review's "keep as a
  // custom lift" finds the row that takes over from it.
  if (spellingCollisions.length > 0) {
    const storedLift = storedTrainingMaxLift(await repos.trainingMax.getTrainingMaxes(program));
    spellingCollisions = spellingCollisions.map((collision) => ({
      ...collision,
      rows: collision.rows.map((row) => ({ ...row, lift: storedLift(row.lift) })),
    }));
  }
  const labelled = <C extends { key: string }>(collisions: C[]) =>
    collisions.map((collision) => ({ ...collision, label: liftNames.get(collision.key) ?? collision.key }));
  return {
    errors,
    preview: {
      ...withUnknown,
      ...(spellingCollisions.length > 0 ? { spellingCollisions: labelled(spellingCollisions) } : {}),
      ...(goalSpellingCollisions.length > 0 ? { goalSpellingCollisions: labelled(goalSpellingCollisions) } : {}),
    },
  };
}

async function parseAndValidate(
  destination: ImportKind,
  table: SpreadsheetCell[][],
  repos: RepositoryBundle,
  liftOverrides: Record<string, string>,
  /** The strength-goal slot map, when the caller has read it already. */
  goalSlotMap?: Readonly<Record<string, string>>,
): Promise<{
  valid: unknown[];
  errors: ImportError[];
  spellingCollisions?: TrainingMaxSpellingCollision[];
  goalSpellingCollisions?: StrengthGoalSpellingCollision[];
}> {
  // lift-records must never reach here. Its only current caller — previewRows()
  // — is reached only after previewImport branches lift-records off to
  // previewLiftRecords. liftRecordsHandler.validate throws unconditionally
  // (import-handlers.ts) rather than silently falling back to a
  // non-custom-lift-aware slot map, so without this explicit guard a future
  // refactor that lost that branch would surface as that generic throw
  // message here instead of a message naming the actual broken invariant
  // (issue #911 review, third pass).
  if (destination === 'lift-records') {
    throw new Error(
      "parseAndValidate must not be called for 'lift-records' — route through previewLiftRecords instead",
    );
  }
  const handler = IMPORT_HANDLERS[destination]!;
  let parsed: unknown[];
  try {
    parsed = handler.parse(table);
  } catch (err) {
    return { valid: [], errors: [{ row: 0, code: 'file-parse-failed', message: `Could not parse file: ${(err as Error).message}` }] };
  }
  if (parsed.length > MAX_IMPORT_ROWS) {
    return {
      valid: [],
      errors: [{ row: 0, code: 'row-limit-exceeded', message: `Import exceeds the ${MAX_IMPORT_ROWS.toLocaleString()}-row limit. Split the file into smaller batches.` }],
    };
  }
  // Training-maxes and strength-goals get a custom-lift-aware slot map built
  // fresh per request (#914), same rationale as lift-records above: special-cased
  // here rather than threading extra context through the generic
  // ImportHandler.validate signature (trainingMaxesHandler.validate /
  // strengthGoalsHandler.validate throw unconditionally as a result — see
  // import-handlers.ts).
  if (destination === 'training-maxes') {
    return validateTrainingMaxImport(parsed as TrainingMax[], await effectiveSlotMapFor(repos));
  }
  if (destination === 'strength-goals') {
    // A kept row previews under its custom lift, as the commit will store it (#1169).
    const slotMap = goalSlotMap ?? (await effectiveSlotMapFor(repos));
    const overrideErrors = unrecognizedGoalOverrides(liftOverrides, slotMap);
    if (overrideErrors.length > 0) return { valid: [], errors: overrideErrors };
    return validateStrengthGoalImport(withLiftOverrides(parsed as StrengthGoalEntry[], liftOverrides), slotMap);
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- Handler signatures are generic across four types; type narrowing from destination covers safety
  return handler.validate(parsed as any);
}
