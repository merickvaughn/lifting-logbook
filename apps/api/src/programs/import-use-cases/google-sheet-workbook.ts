import { GoogleSheetTab, GoogleSheetWorkbookResponse, ImportClassification, ImportKind } from '@lifting-logbook/types';
import { classifyImport, parseGoogleSheetUrl } from '@lifting-logbook/core';
import { stringifyCsv } from '@lifting-logbook/core/csv';
import { InvalidRequestError } from '../../ports/errors';
import { MAX_IMPORT_FILE_BYTES, MAX_IMPORT_ROWS } from '../import-file.util';
import { IMPORT_HANDLERS } from '../import-handlers';
import { GoogleSheetFetchError } from '../../adapters/google-sheets/google-sheet-export.client';
import {
  MAX_TABLE_COLUMNS,
  WorkbookTable,
  XlsxReadError,
  xlsxToTables,
} from '../../adapters/google-sheets/xlsx-to-tables';
import { importLogger as logger } from './import-logger';

/**
 * Why a Google Sheets workbook couldn't be read (#1111): it isn't link-shared (`not-shared`), there
 * is no such sheet (`not-found`), it's past a size limit (`too-large`), or Google failed or sent a
 * workbook that can't be read (`unavailable`). The app-wide `ImportErrorFilter` gives each its
 * status; `isClientError` doesn't count it, so a catch site that asks that must test for it too.
 */
export class GoogleSheetWorkbookError extends Error {
  override readonly name = 'GoogleSheetWorkbookError';

  constructor(
    readonly kind: 'not-shared' | 'not-found' | 'too-large' | 'unavailable',
    message: string,
  ) {
    super(message);
  }
}

/**
 * Fetches a link-shared Google Sheets workbook and classifies each tab (#1111).
 *
 * Returns importable tabs as CSV text; the wizard then sends each chosen tab through the regular
 * import preview and commit as a file, so column mapping, review, commit and undo are identical to
 * a CSV upload. Nothing is written. `download` fetches the workbook's xlsx bytes, throwing a
 * `GoogleSheetFetchError`.
 */
export async function readGoogleSheetWorkbook(
  url: string,
  download: (spreadsheetId: string) => Promise<Buffer>,
): Promise<GoogleSheetWorkbookResponse> {
  const parsed = parseGoogleSheetUrl(url);
  if (!parsed.ok) throw new InvalidRequestError(parsed.message);

  const started = Date.now();
  let buffer: Buffer;
  try {
    buffer = await download(parsed.spreadsheetId);
  } catch (err) {
    // downloadGoogleSheetXlsx wraps every failure in GoogleSheetFetchError.
    if (!(err instanceof GoogleSheetFetchError)) throw err;
    logger.warn({ code: err.code, durationMs: Date.now() - started }, 'Google Sheet fetch failed (#1111)');
    switch (err.code) {
      case 'not-shared':
      case 'not-found':
      case 'too-large':
        throw new GoogleSheetWorkbookError(err.code, err.message);
      default:
        throw new GoogleSheetWorkbookError('unavailable', err.message);
    }
  }

  const parseStarted = Date.now();
  let tables: WorkbookTable[];
  try {
    // +1 for the header row.
    tables = xlsxToTables(buffer, { maxRows: MAX_IMPORT_ROWS + 1 });
  } catch (err) {
    if (!(err instanceof XlsxReadError)) throw err;
    logger.warn({ code: err.code, bytes: buffer.length }, 'Google Sheet workbook could not be read (#1111)');
    if (err.code === 'too-large') throw new GoogleSheetWorkbookError('too-large', err.message);
    throw new GoogleSheetWorkbookError('unavailable', 'Google Sheets returned a workbook that could not be read.');
  }
  const parseMs = Date.now() - parseStarted;

  const tabs = tables.map(({ name, rows, overflow }): GoogleSheetTab => {
    const classification = classifyImport(rows);
    const suggestedKind = suggestedKindFor(classification);
    const tab = { name, rowCount: rows.length, classification, suggestedKind };
    if (overflow === 'rows') {
      return { ...tab, csv: null, skipReason: `More than ${MAX_IMPORT_ROWS} rows, the per-import limit.` };
    }
    if (overflow === 'columns') {
      return { ...tab, csv: null, skipReason: `Has data past column ${MAX_TABLE_COLUMNS}, too wide to import.` };
    }
    if (rows.length < 2) {
      return { ...tab, csv: null, skipReason: 'Has no data rows.' };
    }
    if (suggestedKind === null) {
      return { ...tab, csv: null, skipReason: 'Not recognized as lift history, training maxes, strength goals or a program.' };
    }
    const csv = stringifyCsv(rows);
    // The tab is later uploaded as a file, which the multipart limit would reject.
    if (Buffer.byteLength(csv) > MAX_IMPORT_FILE_BYTES) {
      return { ...tab, csv: null, skipReason: 'Larger than the 5 MB import file limit.' };
    }
    return { ...tab, csv, skipReason: null };
  });

  // Counts and detected kinds only — tab names and cell contents are user data.
  logger.log(
    {
      bytes: buffer.length,
      tabCount: tabs.length,
      importableKinds: tabs.filter((t) => t.csv !== null).map((t) => t.suggestedKind),
      // Importable tabs offered on a best guess rather than an auto-accepted classification.
      bestGuessTabs: tabs.filter((t) => t.csv !== null && t.classification.type === null).length,
      parseMs,
      durationMs: Date.now() - started,
    },
    'Google Sheet workbook fetched (#1111)',
  );
  return { tabs };
}

/**
 * The kind a Google Sheets tab is offered as: the classifier's pick, or for a
 * medium/high-confidence tab that missed auto-accept, its top-scoring kind (the
 * CSV path offers the same tab a manual pick). `classifyImport` lists every kind
 * except the top scorer in `alternatives`, so the top scorer is the one missing.
 */
export function suggestedKindFor(classification: ImportClassification): ImportKind | null {
  if (classification.type !== null) return classification.type;
  if (classification.bucket === 'low') return null;
  const kinds = Object.keys(IMPORT_HANDLERS) as ImportKind[];
  return kinds.find((kind) => !classification.alternatives.some((a) => a.type === kind)) ?? null;
}
