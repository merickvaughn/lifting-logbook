import { doseText, EXPORT_HEADER, applyImportReview } from '@lifting-logbook/core';
import type {
  FileImportDecision,
  ImportDecision,
  SupplementExportColumn,
  SupplementFileRow,
  SupplementImportCandidate,
} from '@lifting-logbook/core';
import type { SupplementDayType } from '@lifting-logbook/types';

import { itemCount } from './supplementExport';
import { refusalMessage } from './writeFailure';

/*
 * Import's rules (#1379, #2216, #3307), shared by the web dialog and the phone's screen: what each
 * review row says, the choices it offers, the counts on the Import button and what a failure says.
 * Reading the rows themselves is core's (`mapSupplementSheet`, `readSupplementFile`).
 */

/** A file size well past any supplement list. */
export const MAX_IMPORT_FILE_BYTES = 1024 * 1024;

export const FILE_TOO_LARGE = 'That file is larger than 1 MB, more than a supplement list needs. Choose the file the export saved.';

export const SHEET_READ_FAILED = 'Couldn’t read that sheet. Check the link and that it’s shared.';

/** The fixed sentence, plus the API's own message when it refused the request, which says why. */
export const importFailure = (err: unknown, fixed: string): string => {
  const why = refusalMessage(err);
  return why ? `${fixed} ${why}` : fixed;
};

/**
 * What a failed import says. Before the request was `sent` (building it failed), or when the API
 * refused it (a 4xx), nothing was saved. Otherwise (offline, a timeout, a 5xx) the rows may have
 * been saved before the answer was lost, and importing again would add them twice, so it says to
 * check first (#3307).
 */
/** An import that updates an item no longer in the list: nothing saved, and how to go on. */
export const ITEM_GONE =
  'Couldn’t import. Nothing was saved. An item this file updates isn’t in your supplements any more. Set its row to Add as new or Skip, or close Import and open it again to match your current list.';

export function importSaveFailure(err: unknown, sent: boolean): string {
  if (!importMayHaveSaved(err, sent)) {
    // A 404 names an item the review matched that has gone since (removed on another device);
    // the API's message carries only its id, which says nothing to the lifter.
    if (err instanceof Error && 'status' in err && err.status === 404) return ITEM_GONE;
    const why = refusalMessage(err);
    return why ? `Couldn’t import. Nothing was saved. ${why}` : 'Couldn’t import. Nothing was saved.';
  }
  return 'Couldn’t tell whether the import saved: no answer came back. Check your supplements before importing again.';
}

/**
 * Whether a failed import may have saved anyway: it was `sent` and the API didn't refuse it. Then
 * the list is read again, and Import stays off so the same rows aren't sent twice (#3307).
 */
export const importMayHaveSaved = (err: unknown, sent: boolean): boolean => sent && refusalMessage(err) === undefined;

export const rowCount = (n: number) => `${n} ${n === 1 ? 'row' : 'rows'}`;

/** What the list says once an import added `added` items and updated `updated`. */
export const importDoneText = (added: number, updated = 0) =>
  updated === 0 ? `Imported ${itemCount(added)}.` : added === 0 ? `Updated ${itemCount(updated)}.` : `Imported ${itemCount(added)} and updated ${itemCount(updated)}.`;

// -- From Google Sheets -----------------------------------------------------------------------

/** Sets row `i`'s decision; a row merging into a row now skipped goes back to Active. */
export const decideSheetRow = (
  decisions: readonly ImportDecision[],
  rows: readonly SupplementImportCandidate[],
  i: number,
  d: ImportDecision,
): ImportDecision[] => decisions.map((x, j) => (j === i ? d : d === 'skip' && x === 'merge' && rows[j]?.duplicateOf === i ? 'active' : x));

/** The row's amount and timing, as the review's second line. */
export const sheetRowLine = (row: SupplementImportCandidate) => [row.amount, row.timing].filter(Boolean).join(' · ') || 'No amount or timing';

/** The row this one repeats, and whether that row is skipped so this one can't merge into it. */
export function sheetRowDuplicate(
  rows: readonly SupplementImportCandidate[],
  decisions: readonly ImportDecision[],
  i: number,
): { target: SupplementImportCandidate; skipped: boolean; text: string } | undefined {
  const r = rows[i];
  const target = r?.duplicateOf === undefined ? undefined : rows[r.duplicateOf];
  if (r?.duplicateOf === undefined || !target) return undefined;
  const skipped = decisions[r.duplicateOf] === 'skip';
  const then = skipped ? `Row ${target.sheetRow} is skipped, so this row can’t be merged into it.` : 'Merge it into that row, or keep both.';
  return { target, skipped, text: `Same supplement as ${target.name} (row ${target.sheetRow}). ${then}` };
}

/** The choices for row `i`; Merge only on a repeat, and not while the row it repeats is skipped. */
export function sheetDecisionOptions(
  rows: readonly SupplementImportCandidate[],
  decisions: readonly ImportDecision[],
  i: number,
): { value: ImportDecision; label: string; disabled?: boolean }[] {
  const dup = sheetRowDuplicate(rows, decisions, i);
  return [
    { value: 'active', label: 'Active' },
    { value: 'pending', label: 'Pending' },
    { value: 'skip', label: 'Skip' },
    ...(dup ? [{ value: 'merge' as const, label: `Merge into row ${dup.target.sheetRow}`, disabled: dup.skipped }] : []),
  ];
}

/** How many items the reviewed sheet rows would import. */
export const sheetImportCount = (rows: readonly SupplementImportCandidate[], decisions: readonly ImportDecision[]) =>
  applyImportReview(rows, decisions).length;

export const sheetImportLabel = (n: number) => `Import ${n} ${n === 1 ? 'item' : 'items'}`;

// -- From a CSV file or pasted copy -----------------------------------------------------------

/** Whether pasted text or a file is a copy for a spreadsheet: a tab on its first line. */
export const isTabSeparated = (text: string) => /^[^\n]*\t/.test(text);

/** The text fields a file row may set, shown under its dosage in the review, in the export's column order. */
const TEXT_DETAILS = ['manufacturer', 'keyCompound', 'purpose', 'timing', 'shortNote', 'longNote', 'category', 'typicalRange'] as const;

/** What the review step says about where the rows came from and what an update changes. */
export const fileReviewHint = (source: string, columns: readonly SupplementExportColumn[]) =>
  `From ${source}, with ${columns.map((c) => EXPORT_HEADER[c]).join(', ')}. Updating an item changes only these; the rest stays as it is.`;

/** The row's doses, as the review's second line. */
export const fileRowDosage = (row: SupplementFileRow, dayTypes: readonly SupplementDayType[]) =>
  row.doses?.map((d) => doseText(d, dayTypes)).join('; ') || (row.doses ? 'No dosage' : 'Dosage not in the file');

/** The row's text fields, or empty when it sets none. */
export const fileRowValues = (row: SupplementFileRow) =>
  TEXT_DETAILS.map((k) => row.details[k] ?? '')
    .filter((v) => v !== '')
    .join(' · ');

/** Whether the row updates an item in the stack, and what it would change, or that it's new. */
export function fileRowMatchText(row: SupplementFileRow): string {
  const match = row.match
    ? `In your stack as ${row.match.name}.${row.unchanged ? ' The file changes nothing on it.' : row.changes ? ` Updating changes its ${row.changes.map((c) => EXPORT_HEADER[c]).join(', ')}.` : ''}`
    : 'New: not in your stack.';
  return row.repeatOf === undefined ? match : `${match} Line ${row.repeatOf} names the same product.`;
}

/** A file row's choice as shown: a row in the stack is updated, added as new or skipped. */
export type FileChoice = 'update' | 'add' | 'active' | 'pending' | 'skip';

/** The choices for a file row. */
export const fileChoiceOptions = (row: SupplementFileRow): { value: FileChoice; label: string }[] =>
  row.match
    ? [
        { value: 'update', label: 'Update' },
        { value: 'add', label: 'Add as new' },
        { value: 'skip', label: 'Skip' },
      ]
    : [
        { value: 'active', label: 'Active' },
        { value: 'pending', label: 'Pending' },
        { value: 'skip', label: 'Skip' },
      ];

/** The shown choice for a decision. */
export const fileChoiceOf = (row: SupplementFileRow, decision: FileImportDecision): FileChoice =>
  row.match && decision !== 'update' && decision !== 'skip' ? 'add' : decision;

/** The decision for a chosen choice: Add as new takes the file's Status, else Active. */
export const fileDecisionOf = (row: SupplementFileRow, choice: FileChoice): FileImportDecision =>
  choice === 'add' ? (row.status ?? 'active') : choice;

/** How many rows the import would send: an Update that changes nothing isn't sent, so it isn't counted. */
export const fileImportCount = (rows: readonly SupplementFileRow[], decisions: readonly FileImportDecision[]) =>
  decisions.filter((d, i) => d !== 'skip' && !(d === 'update' && rows[i]?.unchanged)).length;

export const fileImportLabel = (n: number) => (n === 0 ? 'Nothing to import' : `Import ${n} ${n === 1 ? 'row' : 'rows'}`);

/** The text isn't valid CSV; the message says where, for the lifter. */
export class DelimitedTextError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DelimitedTextError';
  }
}

/**
 * The cells of a CSV file or a copy for a spreadsheet, on the web and the phone (#3307). Core's
 * `parseCsvText` loads csv-parse, which needs a global `Buffer` the phone doesn't have (#1618), so
 * this reads the same grammar without it: a leading byte-order mark dropped, tab-separated when
 * the first line has a tab, double-quoted fields with `""` for a quote, empty lines skipped and
 * rows of any length. Every `\r`, `\n` and `\r\n` ends a row, so a file with mixed line ends (a
 * hand-edited export) reads as it looks; csv-parse keeps to the first kind it sees.
 * `supplementTools.test.ts` checks the two agree on everything else.
 *
 * @throws DelimitedTextError on a quote that isn't closed, or one in the middle of a field.
 */
export function parseDelimitedText(input: string): string[][] {
  const text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
  const delimiter = isTabSeparated(text) ? '\t' : ',';
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let line = 1;
  let i = 0;
  // Whether the current row has begun: an empty line is skipped, not read as a row of one empty cell.
  let started = false;
  const endRow = () => {
    if (started) rows.push([...row, field]);
    row = [];
    field = '';
    started = false;
  };
  while (i < text.length) {
    const ch = text[i];
    if (ch === '"' && field === '') {
      // A quoted field: read to its closing quote.
      const opened = line;
      started = true;
      i++;
      for (;;) {
        if (i >= text.length) throw new DelimitedTextError(`The file isn't valid CSV: the quote opened on line ${opened} isn't closed.`);
        const c = text[i];
        if (c === '"') {
          if (text[i + 1] === '"') {
            field += '"';
            i += 2;
            continue;
          }
          i++;
          break;
        }
        if (c === '\n') line++;
        field += c;
        i++;
      }
      const after = text[i];
      if (after !== undefined && after !== delimiter && after !== '\n' && after !== '\r') {
        throw new DelimitedTextError(`The file isn't valid CSV: line ${line} has text after a closing quote.`);
      }
      // An empty quoted field is still a field: mark it, so a delimiter after it keeps the row.
      continue;
    }
    if (ch === '"') throw new DelimitedTextError(`The file isn't valid CSV: line ${line} has a quote in the middle of a field.`);
    if (ch === delimiter) {
      row.push(field);
      field = '';
      started = true;
      i++;
    } else if (ch === '\r' || ch === '\n') {
      endRow();
      i += ch === '\r' && text[i + 1] === '\n' ? 2 : 1;
      line++;
    } else {
      field += ch;
      started = true;
      i++;
    }
  }
  endRow();
  return rows;
}
