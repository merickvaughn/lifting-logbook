import {
  DEFAULT_EXPORT_COLUMNS,
  SUPPLEMENT_EXPORT_COLUMNS,
  supplementExportRows,
  toCsv,
  toReadableText,
  type SupplementExportColumn,
} from '@lifting-logbook/core';
import type { Stack } from './supplementsView';

/*
 * Export's rules (#2215, #3307), shared by the web dialog and the phone's screen: the columns
 * remembered on the device, the preview, the note on columns no item fills, and the file.
 */

/** The key the columns last chosen on this device are kept under (#2213, decision 4). */
export const EXPORT_COLUMNS_KEY = 'll.supplements.exportColumns.v1';

/** `columns` in the export's order, as they're stored and shown. */
export const orderedExportColumns = (columns: readonly SupplementExportColumn[]): SupplementExportColumn[] =>
  SUPPLEMENT_EXPORT_COLUMNS.filter((c) => columns.includes(c));

/**
 * The stored columns, or the owner's minimum set when none are stored or what's stored isn't JSON.
 * Unknown names are dropped, so a renamed column can't break the export.
 */
export function storedExportColumns(stored: string | null): SupplementExportColumn[] {
  try {
    const parsed: unknown = JSON.parse(stored ?? 'null');
    if (Array.isArray(parsed)) return SUPPLEMENT_EXPORT_COLUMNS.filter((c) => parsed.includes(c));
  } catch {
    // Not JSON: covered by "starts from the minimum set when what's stored isn't JSON" in supplementExport.test.ts.
  }
  return [...DEFAULT_EXPORT_COLUMNS];
}

export const itemCount = (n: number) => `${n} item${n === 1 ? '' : 's'}`;

/**
 * The preview: one item as the readable text writes it, the one that fills the most of the ticked
 * columns (the first on a tie), so ticking a column shows its line whenever any item has it
 * (#2246 usability: the first item had no maker, so ticking Manufacturer seemed to do nothing).
 * The stack must have at least one item.
 */
export function exportPreviewText(stack: Stack, columns: readonly SupplementExportColumn[]): string {
  // Filled cells, not lines: the maker shares the name's line.
  const one = (item: Stack['items'][number]) => ({ items: [item], dayTypes: stack.dayTypes });
  const filled = (item: Stack['items'][number]) =>
    supplementExportRows(one(item), columns)
      .slice(1)
      .flat()
      .filter((cell) => cell.trim() !== '').length;
  // Each item's count once: the first with the most wins a tie.
  const [best] = stack.items
    .map((item) => ({ item, n: filled(item) }))
    .reduce((b, c) => (c.n > b[1] ? [c.item, c.n] : b), [stack.items[0], -1] as [Stack['items'][number] | undefined, number]);
  if (!best) throw new Error('exportPreviewText needs at least one item');
  return toReadableText(one(best), columns);
}

/**
 * The ticked columns no item fills, which the readable text leaves out (#2246 usability: with no
 * maker recorded, a ticked Manufacturer added nothing, and nothing said why).
 */
export function unfilledExportColumns(stack: Stack, columns: readonly SupplementExportColumn[]): string[] {
  const [header = [], ...rows] = supplementExportRows(stack, columns);
  return header.filter((_, i) => rows.every((row) => (row[i] ?? '').trim() === ''));
}

/** "A", "A and B", "A, B and C". */
const listWords = (words: readonly string[]) =>
  words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`;

/**
 * The note under the preview when ticked columns are empty in every item. `asText` names the
 * button that writes the readable text, and `tables` the ones that write every column.
 */
export function unfilledNote(unfilled: readonly string[], asText: string, tables: string): string {
  const one = unfilled.length === 1;
  return `No item has ${listWords(unfilled)} filled in. ${asText} leaves ${one ? 'it' : 'them'} out; ${tables} keep ${one ? 'it as an empty column' : 'them as empty columns'}.`;
}

/** The CSV's file name, by the lifter's local date. */
export const exportFileName = (today: string) => `supplements-${today}.csv`;

/** A byte-order mark, so Excel reads the CSV as UTF-8 (×, µ and curly quotes survive). */
const CSV_BYTE_ORDER_MARK = String.fromCharCode(0xfeff);

/** The CSV file's text, byte-order mark first. */
export const exportCsvText = (stack: Stack, columns: readonly SupplementExportColumn[]) =>
  CSV_BYTE_ORDER_MARK + toCsv(supplementExportRows(stack, columns));
