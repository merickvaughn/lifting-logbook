import type { Ingredient, SupplementDayType, SupplementDose, SupplementItem, SupplementLink, SupplementSlot } from '@lifting-logbook/types';
import { itemIngredients } from './totals';

/**
 * The supplement list as rows, for a CSV download or a copy to the clipboard (#2215). One row per
 * item (#2213, decision 3). The import (#2216) reads these cells back, so their grammar is fixed here:
 *
 * - **Dosage:** entries joined by `; `, each `<Slot> [<amount>] [×<servings>] [(<day type>, <day type>)]`,
 *   e.g. `Pre-workout 3 g ×2 (Lift day); Night 2 g`. Slot is a `SUPPLEMENT_SLOT_LABEL`.
 * - **Ingredients:** entries joined by `; `, each `<Key> <amount> <unit>`, e.g. `Caffeine 200 mg`.
 *   A key is lower case with no spaces, so the import lowercases the first word.
 * - **Links:** entries joined by `; `, each `<label>: <url>`, or the url alone.
 *
 * Free text inside an entry (an amount, a day type's name, a link's label or url) escapes the
 * characters that would end it with a backslash: `\\`, `;`, and in amounts `(`, `)` and `×`, in
 * day type names `,`, `(` and `)`, in labels `:`. The common case has none, so it reads plainly.
 *
 * Purpose and Typical range fall back to the catalog's when the lifter set none, so the export says
 * what the page says; the import drops a value equal to the catalog's (#2216).
 *
 * A spreadsheet that opens the CSV may turn `3-5` into a date: that is the spreadsheet's doing,
 * and the import (#2216) reads cells as text.
 */

/** Each slot's name, as the Supplements page shows it and the Dosage cell writes it. */
export const SUPPLEMENT_SLOT_LABEL: Record<SupplementSlot, string> = {
  pre: 'Pre-workout',
  intra: 'Intra-workout',
  post: 'Post-workout',
  all: 'Throughout the day',
  am: 'Morning',
  noon: 'Afternoon',
  pm: 'Night',
};

export const SUPPLEMENT_EXPORT_COLUMNS = [
  'product',
  'manufacturer',
  'compound',
  'purpose',
  'dosage',
  'timing',
  'shortNote',
  'longNote',
  'status',
  'category',
  'typicalRange',
  'ingredients',
  'links',
] as const;
export type SupplementExportColumn = (typeof SUPPLEMENT_EXPORT_COLUMNS)[number];

/** Each column's header, which the import matches case-insensitively. */
export const EXPORT_HEADER: Record<SupplementExportColumn, string> = {
  product: 'Product',
  manufacturer: 'Manufacturer',
  compound: 'Compound',
  purpose: 'Purpose',
  dosage: 'Dosage',
  timing: 'Timing',
  shortNote: 'Short note',
  longNote: 'Long note',
  status: 'Status',
  category: 'Category',
  typicalRange: 'Typical range',
  ingredients: 'Ingredients',
  links: 'Links',
};

/** The owner's minimum set (#2213): ticked when the export dialog first opens. */
export const DEFAULT_EXPORT_COLUMNS: readonly SupplementExportColumn[] = [
  'product',
  'manufacturer',
  'compound',
  'purpose',
  'dosage',
  'timing',
  'shortNote',
  'longNote',
];

/** Joins the entries of a Dosage, Ingredients or Links cell. */
const LIST_SEPARATOR = '; ';

/** `text` with a backslash before each backslash, `;` and each of `reserved`. */
const escape = (text: string, reserved: string) =>
  [...text].map((ch) => (ch === '\\' || ch === ';' || reserved.includes(ch) ? `\\${ch}` : ch)).join('');

/** A number as JavaScript writes it: `1.5`, `0.3333333333333333`; no thousands separator, so it reads back. */
const number = (n: number) => String(n);

/**
 * One dose as `Pre-workout 3 g ×2 (Lift day, Rest day)`: slot, amount, servings when not 1, day
 * types by name. A day type the stack no longer has is written by its id rather than dropped, since
 * no day types means every day.
 */
export function doseText(dose: SupplementDose, dayTypes: readonly SupplementDayType[]): string {
  const names = dose.dayTypes.map((id) => escape(dayTypes.find((d) => d.id === id)?.name ?? id, ',()'));
  return [
    SUPPLEMENT_SLOT_LABEL[dose.slot],
    escape(dose.amount.trim(), '()×'),
    dose.servings === 1 ? '' : `×${number(dose.servings)}`,
    names.length > 0 ? `(${names.join(', ')})` : '',
  ]
    .filter((p) => p !== '')
    .join(' ');
}

/** `l-theanine` as `L-theanine`: keys are lower case, so the import lowercases to read one back. */
const ingredientText = (i: Ingredient) => `${i.key.charAt(0).toUpperCase()}${i.key.slice(1)} ${number(i.amount)} ${i.unit}`;
const linkText = (l: SupplementLink) => (l.label.trim() === '' ? escape(l.url, '') : `${escape(l.label.trim(), ':')}: ${escape(l.url, '')}`);

function exportCell(item: SupplementItem, column: SupplementExportColumn, dayTypes: readonly SupplementDayType[]): string {
  switch (column) {
    case 'product':
      return item.name;
    case 'manufacturer':
      return item.manufacturer;
    case 'compound':
      return item.keyCompound;
    case 'purpose':
      return item.purpose.trim() !== '' ? item.purpose : (item.reference?.uses ?? []).join(LIST_SEPARATOR);
    case 'dosage':
      return item.doses.map((d) => doseText(d, dayTypes)).join(LIST_SEPARATOR);
    case 'timing':
      return item.timing;
    case 'shortNote':
      return item.shortNote;
    case 'longNote':
      return item.longNote;
    case 'status':
      return item.status === 'pending' ? 'Pending' : 'Active';
    case 'category':
      return item.category;
    case 'typicalRange':
      return item.typicalRange.trim() !== '' ? item.typicalRange : (item.reference?.typicalRange ?? '');
    case 'ingredients':
      return itemIngredients(item).map(ingredientText).join(LIST_SEPARATOR);
    case 'links':
      return item.links.map(linkText).join(LIST_SEPARATOR);
  }
}

interface ExportStack {
  items: readonly SupplementItem[];
  dayTypes: readonly SupplementDayType[];
}

/** `columns` in the order the export lists them, whatever order they're given in. */
const inOrder = (columns: readonly SupplementExportColumn[]) => SUPPLEMENT_EXPORT_COLUMNS.filter((c) => columns.includes(c));

/** The header row and one row per item, in the order given. */
export function supplementExportRows(stack: ExportStack, columns: readonly SupplementExportColumn[]): string[][] {
  const chosen = inOrder(columns);
  return [chosen.map((c) => EXPORT_HEADER[c]), ...stack.items.map((item) => chosen.map((c) => exportCell(item, c, stack.dayTypes)))];
}

/**
 * A cell a spreadsheet would run as a formula gets a leading `'` (OWASP, CSV Injection:
 * https://owasp.org/www-community/attacks/CSV_Injection): one starting with `=`, `+`, `-` or `@`,
 * their full-width forms, any of those after leading spaces, a tab or a carriage return. A cell
 * already starting with `'` gets one too, so `unguardCell` takes off exactly one and every value
 * reads back as written. Google Sheets hides the `'`; Excel opening a CSV shows it.
 */
const NEEDS_GUARD = /^(?:['\t\r]|\s*[=+\-@\u{FF1D}\u{FF0B}\u{FF0D}\u{FF20}])/u;
export const guardCell = (cell: string) => (NEEDS_GUARD.test(cell) ? `'${cell}` : cell);
export const unguardCell = (cell: string) => (cell.startsWith("'") && NEEDS_GUARD.test(cell.slice(1)) ? cell.slice(1) : cell);

/** A cell quoted when it holds the separator, a quote or a line break (RFC 4180, https://www.rfc-editor.org/rfc/rfc4180). */
function quote(cell: string, separator: string): string {
  const guarded = guardCell(cell);
  return guarded.includes(separator) || /["\r\n]/.test(guarded) ? `"${guarded.replace(/"/g, '""')}"` : guarded;
}

/** The rows as CSV, CRLF line ends (RFC 4180). */
export const toCsv = (rows: readonly string[][]) => rows.map((r) => r.map((c) => quote(c, ',')).join(',')).join('\r\n') + '\r\n';

/** The rows tab-separated, quoted the same way, so a paste into a spreadsheet fills one cell each. */
export const toTsv = (rows: readonly string[][]) => rows.map((r) => r.map((c) => quote(c, '\t')).join('\t')).join('\n');

/**
 * The list as readable text: a block per item, its product (and manufacturer, when that column is
 * chosen) as the first line, then one `Header: value` line per other chosen column that isn't
 * blank. The first line is guarded like a cell, since a paste into a spreadsheet puts it in one.
 */
export function toReadableText(stack: ExportStack, columns: readonly SupplementExportColumn[]): string {
  const chosen = inOrder(columns);
  const rest = chosen.filter((c) => c !== 'product' && c !== 'manufacturer');
  return stack.items
    .map((item) => {
      const maker = chosen.includes('manufacturer') && item.manufacturer.trim() !== '' ? ` (${item.manufacturer})` : '';
      const title = chosen.includes('product') ? `${item.name}${maker}` : maker.trim();
      const lines = rest.flatMap((c) => {
        const value = exportCell(item, c, stack.dayTypes);
        return value.trim() === '' ? [] : [`  ${EXPORT_HEADER[c]}: ${value}`];
      });
      return [guardCell(title || 'Supplement'), ...lines].join('\n');
    })
    .join('\n\n');
}
