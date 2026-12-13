import type { Ingredient, SupplementDayType, SupplementDose, SupplementItem, SupplementLink, SupplementSlot } from '@lifting-logbook/types';
import { itemIngredients } from './totals';

/**
 * The supplement list as rows, for a CSV download or a copy to the clipboard (#2215). One row per
 * item (#2213, decision 3): its doses go in one Dosage cell, `Pre-workout 3 g ×2 (Lift day); Night
 * 2 g`, and its ingredients in one Ingredients cell, `Caffeine 200 mg; L-theanine 100 mg`. The
 * import (#2216) reads both back with `parseDosage` and `parseIngredients`.
 */

/** Each slot's name in the Dosage cell: the page's own labels, so the cell reads as the page does. */
export const EXPORT_SLOT_NAME: Record<SupplementSlot, string> = {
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
export const LIST_SEPARATOR = '; ';

/** `3` as `3`, `1.5` as `1.5`: no trailing zeros, no thousands separator, so it reads back. */
const number = (n: number) => String(Number(n.toFixed(6)));

/** One dose as `Pre-workout 3 g ×2 (Lift day, Rest day)`: slot, amount, servings when not 1, day types by name. */
export function doseText(dose: SupplementDose, dayTypes: readonly SupplementDayType[]): string {
  const names = dose.dayTypes.flatMap((id) => dayTypes.find((d) => d.id === id)?.name ?? []);
  return [
    EXPORT_SLOT_NAME[dose.slot],
    dose.amount.trim(),
    dose.servings === 1 ? '' : `×${number(dose.servings)}`,
    names.length > 0 ? `(${names.join(', ')})` : '',
  ]
    .filter((p) => p !== '')
    .join(' ');
}

/** `l-theanine` as `L-theanine`: keys are lower case, so the import lowercases to read one back. */
const ingredientText = (i: Ingredient) => `${i.key.charAt(0).toUpperCase()}${i.key.slice(1)} ${number(i.amount)} ${i.unit}`;
const linkText = (l: SupplementLink) => (l.label.trim() === '' ? l.url : `${l.label.trim()}: ${l.url}`);

/** The cell of `column` for `item`. Purpose falls back to the catalog's uses when the lifter set none. */
export function exportCell(item: SupplementItem, column: SupplementExportColumn, dayTypes: readonly SupplementDayType[]): string {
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
      return item.typicalRange || item.reference?.typicalRange || '';
    case 'ingredients':
      return itemIngredients(item).map(ingredientText).join(LIST_SEPARATOR);
    case 'links':
      return item.links.map(linkText).join(LIST_SEPARATOR);
  }
}

/** The header row and one row per item, in the order given, for `columns` in the order the export lists them. */
export function supplementExportRows(
  stack: { items: readonly SupplementItem[]; dayTypes: readonly SupplementDayType[] },
  columns: readonly SupplementExportColumn[],
): string[][] {
  const chosen = SUPPLEMENT_EXPORT_COLUMNS.filter((c) => columns.includes(c));
  return [chosen.map((c) => EXPORT_HEADER[c]), ...stack.items.map((item) => chosen.map((c) => exportCell(item, c, stack.dayTypes)))];
}

/**
 * A cell a spreadsheet would run as a formula gets a leading `'`, which spreadsheets show as text
 * (OWASP, CSV Injection: https://owasp.org/www-community/attacks/CSV_Injection). The import takes
 * it off again (`unguardCell`).
 */
const FORMULA_START = /^[=+\-@\t\r]/;
export const guardCell = (cell: string) => (FORMULA_START.test(cell) ? `'${cell}` : cell);
export const unguardCell = (cell: string) => (cell.startsWith("'") && FORMULA_START.test(cell.slice(1)) ? cell.slice(1) : cell);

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
 * The rows as readable text: a block per item, its product (with the manufacturer, when that column
 * is chosen) as the first line, then one `Header: value` line per non-blank cell.
 */
export function toReadableText(rows: readonly string[][]): string {
  const [header = [], ...body] = rows;
  const at = (name: string) => header.indexOf(name);
  const product = at(EXPORT_HEADER.product);
  const maker = at(EXPORT_HEADER.manufacturer);
  return body
    .map((row) => {
      const title = [product >= 0 ? row[product] : '', maker >= 0 && row[maker] ? `(${row[maker]})` : ''].filter(Boolean).join(' ');
      const lines = row.flatMap((cell, i) => (i === product || i === maker || cell.trim() === '' ? [] : [`${header[i]}: ${cell}`]));
      return [title || 'Supplement', ...lines.map((l) => `  ${l}`)].join('\n');
    })
    .join('\n\n');
}
