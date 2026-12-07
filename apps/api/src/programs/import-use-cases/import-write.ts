import { ImportBreakdown, ImportKind, ImportPreview, ImportWriteResult } from '@lifting-logbook/types';
import { isLiftRecordExport } from '@lifting-logbook/core';
import type { SpreadsheetCell } from '@lifting-logbook/core';
import { RepositoryBundle } from '../../ports/factory';
import { InvalidRequestError } from '../../ports/errors';
import { assignImportDate } from '../import-assign';
import type { BreakdownChoices } from './breakdown-import';
import { CommitRows, RowChoices, resolveImportRows } from './import-rows';

/** What `mode=commit` and `mode=dry-run` are asked to write: the same request, so the same rows (#1123). */
export interface ImportWriteInput extends RowChoices {
  program: string;
  destination: ImportKind;
  /** The file's cells, header row first, with Review's column remapping applied. */
  table: SpreadsheetCell[][];
  /** Whether the Assign step is on (`IMPORT_ASSIGN_ENABLED`). */
  assignEnabled: boolean;
  /** The lifter's confirmed Assign grouping (#1254), or null. */
  breakdown: ImportBreakdown | null;
  /** Review's lift for each name the account doesn't know (#1575). Unread with a breakdown. */
  reviewLiftNames: Record<string, string>;
  /** The lifter's day, `YYYY-MM-DD`, which bounds a lift record's date (#1427). */
  today: string | undefined;
}

/** A write the lifter grouped on the Assign step, or the rows of any other. */
export type PreparedImportWrite =
  | { kind: 'breakdown'; choices: BreakdownChoices }
  | { kind: 'rows'; rows: CommitRows };

/**
 * Reads a commit's or dry run's request into what it writes. A breakdown is checked against the
 * Assign step here; any other write's rows are re-parsed and validated (#1123).
 */
export async function prepareImportWrite(repos: RepositoryBundle, input: ImportWriteInput): Promise<PreparedImportWrite> {
  const { program, destination, table, assignEnabled, excludeKeys, liftOverrides } = input;
  // With the Assign step on, an export isn't split: its sets are sets, whatever their notes
  // say (decision 22), as `mode=assign` and the preview already treat it.
  const exported = assignEnabled && destination === 'lift-records' && isLiftRecordExport(table[0] ?? []);
  const splitDest = input.splitDest && !exported;
  if (input.breakdown) {
    if (!assignEnabled) throw new InvalidRequestError('A breakdown needs the Assign step, which is off');
    if (destination !== 'lift-records') {
      throw new InvalidRequestError('A breakdown groups lift records: send destination=lift-records');
    }
    return {
      kind: 'breakdown',
      choices: {
        breakdown: input.breakdown,
        excludeKeys,
        liftOverrides,
        splitDest,
        exported,
        importDate: assignImportDate(input.today),
      },
    };
  }
  // With the flag on, read blank numbers as the preview does, so the strict validator
  // rejects them rather than storing `Number('')`'s 0 that Review never showed (#1253).
  const rows = await resolveImportRows(destination, table, repos, { excludeKeys, liftOverrides, splitDest }, {
    readBlanks: assignEnabled,
    program,
    reviewLiftNames: input.reviewLiftNames,
    // The lifter's day bounds a lift record's date, not the server's (#1427).
    ...(destination === 'lift-records' ? { importDate: assignImportDate(input.today) } : {}),
  });
  return { kind: 'rows', rows };
}

export function previewCounts(preview: ImportPreview): ImportWriteResult {
  return { created: preview.creates, updated: preview.updates, skipped: preview.skips };
}

export function sumCounts(results: readonly ImportWriteResult[]): ImportWriteResult {
  return results.reduce(
    (sum, r) => ({ created: sum.created + r.created, updated: sum.updated + r.updated, skipped: sum.skipped + r.skipped }),
    { created: 0, updated: 0, skipped: 0 },
  );
}
