import type {
  Ingredient,
  IngredientUnit,
  SupplementDayType,
  SupplementDose,
  SupplementImportBody,
  SupplementImportRowBody,
  SupplementImportUpdateBody,
  SupplementItem,
  SupplementItemDetails,
  SupplementLink,
  SupplementSlot,
  SupplementStatus,
} from '@lifting-logbook/types';
import { INGREDIENT_UNITS, SUPPLEMENT_IMPORT_MAX, SUPPLEMENT_TEXT_MAX, WORKOUT_SLOTS } from '@lifting-logbook/types/values';
import { catalogReference, findSupplement } from '../catalog/supplements';
import type { SpreadsheetCell } from '../models';
import { type HttpUrl, parseHttpUrl } from '../utils/httpUrl';
import { isSameData, itemChanges } from './apply';
import { itemIngredients } from './totals';
import { EXPORT_HEADER, SUPPLEMENT_EXPORT_COLUMNS, SUPPLEMENT_SLOT_LABEL, type SupplementExportColumn, unguardCell } from './export';

/**
 * Reads a supplement list back from its export (#2216): the rows of a CSV file or a copy for a
 * spreadsheet, already split into cells. Headers are matched case-insensitively against the
 * export's; a column the export doesn't write is ignored, and a column the file lacks is left as
 * it is in the stack. Cells follow the grammar in `export.ts`.
 *
 * A Dosage entry may start with a slot's label or a common word for it (`Bedtime`, `pre-workout`,
 * `anytime`; `SLOT_WORDS`), since a lifter edits the file by hand.
 *
 * What can't be read is reported per row, never guessed: an entry with an unknown slot, an
 * ingredient with an unknown unit, an invalid link or Status, and a day type the stack doesn't
 * have are each left out with a problem naming them. A workout-slot dose left with no day types
 * is left out too, since it must name one.
 */

/** A file row, read, before the lifter reviews it. */
export interface SupplementFileRow {
  /** 0-based among the file's rows. */
  index: number;
  /** The row's line in the file, the header being line 1. */
  fileRow: number;
  name: string;
  /** The item in the stack with the same product name, which the row starts out updating. */
  match?: { id: string; name: string };
  /** The catalog entry the name finds, used when the row is added. */
  catalogKey?: string;
  /** Only the file's columns; a column it lacks is absent. */
  details: Partial<Omit<SupplementItemDetails, 'name'>>;
  /**
   * Columns whose value only repeats reference text the export wrote in place of the lifter's
   * own, left out of an update (`update`) or an add (`add`) so the reference doesn't become theirs.
   */
  fromReference: { update: ReferenceColumn[]; add: ReferenceColumn[] };
  doses?: SupplementDose[];
  status?: SupplementStatus;
  /** The matched item is a mix: its ingredients come from its parts, so an update leaves them. */
  mix?: true;
  /** Updating the matched item would change nothing: the row is left out of an update. */
  unchanged?: true;
  /** The columns updating the matched item would change, in the export's order. */
  changes?: SupplementExportColumn[];
  /** The file line of an earlier row naming the same product; this row starts on Skip. */
  repeatOf?: number;
  /** What couldn't be read, each a sentence for the review step. */
  problems: string[];
}

/** The two fields the export fills from the catalog's reference when the lifter set none. */
type ReferenceColumn = 'purpose' | 'typicalRange';

export type SupplementFileRead =
  | { ok: true; columns: SupplementExportColumn[]; rows: SupplementFileRow[] }
  | { ok: false; error: string };

interface Stack {
  items: readonly SupplementItem[];
  dayTypes: readonly SupplementDayType[];
}

const NAME_MAX = SUPPLEMENT_TEXT_MAX.name;
const TEXT_MAX = SUPPLEMENT_TEXT_MAX.text;
/** The import endpoint's limits (`ImportSupplementsDto`): rows per request and entries per list. */
const MAX_FILE_ROWS = SUPPLEMENT_IMPORT_MAX.rows;
const LIST_MAX = SUPPLEMENT_IMPORT_MAX.list;
const clamp = (s: string, max: number) => (s.length > max ? [...s].slice(0, max).join('') : s);
const norm = (s: string) => s.trim().toLowerCase();

/** `text` split at each `separator` not escaped by a backslash; the backslashes are kept. */
function splitUnescaped(text: string, separator: string): string[] {
  const parts: string[] = [];
  let current = '';
  for (let i = 0; i < text.length; i++) {
    const ch = text.charAt(i);
    if (ch === '\\' && i + 1 < text.length) {
      current += ch + text.charAt(++i);
    } else if (ch === separator) {
      parts.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  parts.push(current);
  return parts;
}

/** Where `ch` first appears in `text` not escaped, or -1. */
function indexUnescaped(text: string, ch: string): number {
  for (let i = 0; i < text.length; i++) {
    if (text.charAt(i) === '\\') i++;
    else if (text.charAt(i) === ch) return i;
  }
  return -1;
}

const unescape = (text: string) => text.replace(/\\(.)/gu, '$1');

/**
 * A list cell's entries: split at unescaped `;`, trimmed, blanks dropped, and at most `LIST_MAX`,
 * the rest named in `problems`.
 */
function entries(cell: string, column: string, problems: string[]): string[] {
  const all = splitUnescaped(cell, ';')
    .map((e) => e.trim())
    .filter((e) => e !== '');
  if (all.length > LIST_MAX) problems.push(`${column} has ${all.length} entries, more than ${LIST_MAX}, so the rest were left out.`);
  return all.slice(0, LIST_MAX);
}

/**
 * Whether a link `parseHttpUrl` read also passes the API's link check (`@IsUrl` in `LinkDto`,
 * validator.js's `isURL` with its defaults), so one link can't fail the whole import: no user
 * name or password (which `isURL` allows, but a saved link shouldn't carry), no port 0, and a
 * host that is a plain IPv4 address (no leading zeros) or an ASCII domain: labels of letters,
 * digits and hyphens, at most 63 long, ending in letters or `xn--` punycode.
 *
 * Deliberately narrower than `isURL`, never wider: a link it refuses is named on its row, while a
 * link the API refuses would fail the whole import. So a host in another script must be written
 * as punycode. `supplements.dto.spec.ts` checks, over a generated set of links, that every link
 * kept here passes `LinkDto`.
 */
function savableLink(url: string, parsed: HttpUrl): boolean {
  const authority = url.replace(/^https?:\/\//iu, '').split(/[/?#]/u)[0] ?? '';
  if (authority.includes('@') || parsed.port === '0') return false;
  const host = parsed.hostname;
  if (IPV4.test(host)) return true;
  const labels = host.split('.');
  return (
    labels.length > 1 &&
    labels.every((l) => /^[a-z0-9-]{1,63}$/iu.test(l) && !l.startsWith('-') && !l.endsWith('-')) &&
    /^([a-z]{2,}|xn--[a-z0-9-]+)$/iu.test(labels[labels.length - 1] ?? '')
  );
}

const OCTET = '(25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)';
const IPV4 = new RegExp(`^${OCTET}(\\.${OCTET}){3}$`, 'u');

/** Slot labels longest first, so `Pre-workout` isn't read as a shorter label's prefix. */
const SLOTS = (Object.entries(SUPPLEMENT_SLOT_LABEL) as [SupplementSlot, string][]).sort((a, b) => b[1].length - a[1].length);

const isWorkoutSlot = (slot: SupplementSlot) => (WORKOUT_SLOTS as readonly string[]).includes(slot);

/**
 * Words a lifter editing the file may write for a slot, read as the slot (the sheet import's
 * timing words, #1379, plus the time-of-day names), each followed by a space or the end.
 */
const SLOT_WORDS: readonly [SupplementSlot, RegExp][] = [
  ['pm', /^(bed\s?time|pre-?\s?bed|before bed|evening|pm)(?=\s|$)/iu],
  ['pre', /^(pre-?\s?workout)(?=\s|$)/iu],
  ['intra', /^(intra-?\s?workout)(?=\s|$)/iu],
  ['post', /^(post-?\s?workout)(?=\s|$)/iu],
  ['all', /^(any\s?time|all day)(?=\s|$)/iu],
  ['am', /^(am)(?=\s|$)/iu],
  ['noon', /^(noon|midday)(?=\s|$)/iu],
];

/** The entry's slot and the label text it starts with: a slot label, or one of `SLOT_WORDS`. */
function slotOf(entry: string): [SupplementSlot, string] | undefined {
  const lower = entry.toLowerCase();
  const label = SLOTS.find(([, l]) => lower.startsWith(l.toLowerCase()) && /^(\s|$)/.test(entry.slice(l.length)));
  if (label) return [label[0], entry.slice(0, label[1].length)];
  for (const [slot, word] of SLOT_WORDS) {
    const m = word.exec(entry);
    if (m) return [slot, m[0]];
  }
  return undefined;
}

function readDose(entry: string, dayTypes: readonly SupplementDayType[], problems: string[]): SupplementDose | undefined {
  const found = slotOf(entry);
  if (!found) {
    problems.push(`Dosage “${unescape(entry)}” doesn’t start with a timing slot (${Object.values(SUPPLEMENT_SLOT_LABEL).join(', ')}), so it was left out.`);
    return undefined;
  }
  const [slot, written] = found;
  const label = SUPPLEMENT_SLOT_LABEL[slot];
  let rest = entry.slice(written.length).trim();
  let names: string[] = [];
  const open = indexUnescaped(rest, '(');
  if (open >= 0 && rest.endsWith(')')) {
    names = splitUnescaped(rest.slice(open + 1, -1), ',')
      .map((n) => unescape(n.trim()))
      .filter((n) => n !== '');
    rest = rest.slice(0, open).trim();
  }
  let servings = 1;
  const times = indexUnescaped(rest, '×');
  if (times >= 0) {
    const written = rest.slice(times + 1).trim();
    const n = Number(written);
    if (written !== '' && Number.isFinite(n) && n >= 0) servings = n;
    else problems.push(`Dosage “${unescape(entry)}” has servings that aren’t a number, so 1 was used.`);
    rest = rest.slice(0, times).trim();
  }
  const ids: string[] = [];
  for (const name of names) {
    const dayType = dayTypes.find((d) => norm(d.name) === norm(name) || d.id === name);
    if (dayType) ids.push(dayType.id);
    else problems.push(`Day type “${name}” isn’t one of your day types, so ${label} leaves it out.`);
  }
  // A workout dose naming none takes every day type, as the import of a new row does.
  if (isWorkoutSlot(slot) && names.length === 0) ids.push(...dayTypes.map((d) => d.id));
  if (isWorkoutSlot(slot) && ids.length === 0) {
    problems.push(`${label} names no day type you have, and a workout dose needs one, so it was left out.`);
    return undefined;
  }
  return { slot, amount: clamp(unescape(rest), NAME_MAX), servings, dayTypes: ids };
}

function readIngredient(entry: string, problems: string[]): Ingredient | undefined {
  const m = /^(\S+)\s+(\S+)\s+(\S+)$/u.exec(unescape(entry));
  const amount = Number(m?.[2]);
  const unit = m?.[3]?.toLowerCase() ?? '';
  if (!m || !Number.isFinite(amount) || amount < 0) {
    problems.push(`Ingredient “${unescape(entry)}” isn’t a name, an amount and a unit, so it was left out.`);
    return undefined;
  }
  if (!(INGREDIENT_UNITS as readonly string[]).includes(unit)) {
    problems.push(`Ingredient “${unescape(entry)}” has unit “${m[3] ?? ''}”, not ${INGREDIENT_UNITS.join(', ')}, so it was left out.`);
    return undefined;
  }
  return { key: clamp((m[1] ?? '').toLowerCase(), NAME_MAX), amount, unit: unit as IngredientUnit };
}

function readLink(entry: string, problems: string[]): SupplementLink | undefined {
  const plain = unescape(entry);
  const colon = /^https?:\/\//iu.test(plain) ? -1 : indexUnescaped(entry, ':');
  const label = colon < 0 ? '' : unescape(entry.slice(0, colon).trim());
  const url = colon < 0 ? plain : unescape(entry.slice(colon + 1).trim());
  const parsed = parseHttpUrl(url);
  if (!parsed || !savableLink(url, parsed) || url.length > TEXT_MAX || label.length > SUPPLEMENT_TEXT_MAX.linkLabel) {
    problems.push(`Link “${plain}” isn’t a web link this app can save, so it was left out.`);
    return undefined;
  }
  return { label, url };
}

/**
 * The reference columns whose value is the reference text the export writes when the lifter set
 * none (`own` lacks its own value), so reading it back would make the reference theirs.
 */
function repeatsReference(
  details: SupplementFileRow['details'],
  reference: SupplementItem['reference'],
  own?: SupplementItem,
): ReferenceColumn[] {
  if (!reference) return [];
  const written: Record<ReferenceColumn, string> = {
    purpose: (reference.uses ?? []).join('; ').trim(),
    typicalRange: (reference.typicalRange ?? '').trim(),
  };
  return (['purpose', 'typicalRange'] as const).filter((k) => {
    const value = details[k];
    // Blank after trimming, as the export judges it (`export.ts`), counts as no value of their own.
    return value !== undefined && value !== '' && value === written[k] && !own?.[k]?.trim();
  });
}

/**
 * The file's rows, read against the stack. Not ok when the rows have no header naming a Product
 * column, or no rows under it.
 */
export function readSupplementFile(table: readonly (readonly SpreadsheetCell[])[], stack: Stack): SupplementFileRead {
  // `parseCsvText` reads every cell as text; anything else is written as text.
  const text = (c: SpreadsheetCell | undefined) => (c === null || c === undefined ? '' : String(c));
  const header = (table[0] ?? []).map((c) => norm(unguardCell(text(c))));
  const at = new Map<SupplementExportColumn, number>();
  for (const column of SUPPLEMENT_EXPORT_COLUMNS) {
    const i = header.indexOf(EXPORT_HEADER[column].toLowerCase());
    if (i >= 0) at.set(column, i);
  }
  if (!at.has('product')) {
    return { ok: false, error: 'The first row has no Product column. Use a file this app exported, or add a Product header.' };
  }
  // Counted before reading, so an oversized paste isn't read row by row only to be refused.
  const productAt = at.get('product') ?? 0;
  const named = table.slice(1).filter((cells) => unguardCell(text(cells[productAt])).trim() !== '').length;
  if (named > MAX_FILE_ROWS) {
    return { ok: false, error: `The file has ${named} rows; an import takes at most ${MAX_FILE_ROWS}. Split it into smaller files.` };
  }
  const rows: SupplementFileRow[] = [];
  /** Each product name's first file line, so a repeat is flagged. */
  const firstLine = new Map<string, number>();
  table.slice(1).forEach((cells, r) => {
    const cell = (column: SupplementExportColumn) => {
      const i = at.get(column);
      // A short row (a hand-edited copy's) lacks its last cells: those columns are left as they are.
      return i === undefined || i >= cells.length ? undefined : unguardCell(text(cells[i])).trim();
    };
    const name = clamp(cell('product') ?? '', NAME_MAX);
    if (name === '') return;
    const problems: string[] = [];
    // A repeat isn't a problem with the row: the review says so, and refuses two kept (`fileImportConflict`).
    const repeatOf = firstLine.get(norm(name));
    if (repeatOf === undefined) firstLine.set(norm(name), r + 2);
    const matched = stack.items.find((i) => norm(i.name) === norm(name));
    const entry = findSupplement(name);
    const details: SupplementFileRow['details'] = {};
    const setText = (column: SupplementExportColumn, key: 'manufacturer' | 'keyCompound' | 'timing' | 'category') => {
      const value = cell(column);
      if (value !== undefined) details[key] = clamp(value, NAME_MAX);
    };
    setText('manufacturer', 'manufacturer');
    setText('compound', 'keyCompound');
    setText('timing', 'timing');
    setText('category', 'category');
    const purpose = cell('purpose');
    if (purpose !== undefined) details.purpose = clamp(purpose, TEXT_MAX);
    const range = cell('typicalRange');
    if (range !== undefined) details.typicalRange = clamp(range, NAME_MAX);
    const shortNote = cell('shortNote');
    if (shortNote !== undefined) details.shortNote = clamp(shortNote, TEXT_MAX);
    const longNote = cell('longNote');
    if (longNote !== undefined) details.longNote = clamp(longNote, TEXT_MAX);
    // Read in the export's column order, so the problems are listed in it.
    const dosage = cell('dosage');
    const doses = dosage === undefined ? undefined : entries(dosage, 'Dosage', problems).flatMap((e) => readDose(e, stack.dayTypes, problems) ?? []);
    const ingredients = cell('ingredients');
    if (ingredients !== undefined) {
      const read = entries(ingredients, 'Ingredients', problems).flatMap((e) => readIngredient(e, problems) ?? []);
      // A mix's cell is its parts' ingredients, which the export flattens: they aren't the mix's
      // own, so an update leaves them (`mix`), though an add keeps them.
      details.ingredients = read;
      if (matched?.parts && !isSameData(read, itemIngredients(matched))) {
        problems.push(`${matched.name} is a mix, so its ingredients come from its parts: updating it leaves Ingredients as they are.`);
      }
    }
    const links = cell('links');
    if (links !== undefined) details.links = entries(links, 'Links', problems).flatMap((e) => readLink(e, problems) ?? []);
    const statusCell = cell('status');
    let status: SupplementStatus | undefined;
    if (statusCell !== undefined && statusCell !== '') {
      if (norm(statusCell) === 'active' || norm(statusCell) === 'pending') status = norm(statusCell) as SupplementStatus;
      else problems.push(`Status “${statusCell}” isn’t Active or Pending, so it was left as it is.`);
    }
    const fromReference = {
      update: matched ? repeatsReference(details, matched.reference, matched) : [],
      add: repeatsReference(details, entry ? catalogReference(entry) : undefined),
    };
    const row: SupplementFileRow = {
      index: rows.length,
      fileRow: r + 2,
      name,
      ...(matched ? { match: { id: matched.id, name: matched.name } } : {}),
      ...(entry ? { catalogKey: entry.key } : {}),
      details,
      fromReference,
      ...(doses === undefined ? {} : { doses }),
      ...(status === undefined ? {} : { status }),
      ...(matched?.parts ? { mix: true as const } : {}),
      ...(repeatOf === undefined ? {} : { repeatOf }),
      problems,
    };
    // The API's own rule (`itemChanges`) on the update this row would send.
    if (matched) {
      const changes = itemChanges(matched, updateFields(row));
      if (changes.length === 0) row.unchanged = true;
      else row.changes = changedColumns(changes);
    }
    rows.push(row);
  });
  if (rows.length === 0) return { ok: false, error: 'The file has no rows with a product under its header.' };
  return { ok: true, columns: [...at.keys()], rows };
}

/** What the lifter decides for a row: update the matched item, add it (active or pending), or skip it. */
export type FileImportDecision = 'update' | 'active' | 'pending' | 'skip';

/**
 * A review's starting decisions: Skip a row repeating an earlier one's product, Update a row that
 * matches an item, else the file's Status, else Active.
 */
export const defaultFileDecisions = (rows: readonly SupplementFileRow[]): FileImportDecision[] =>
  rows.map((r) => (r.repeatOf !== undefined ? 'skip' : r.match ? 'update' : (r.status ?? 'active')));

/** `details` without the columns that only repeat reference text. */
const withoutReference = (details: SupplementFileRow['details'], columns: readonly ReferenceColumn[]) =>
  Object.fromEntries(Object.entries(details).filter(([k]) => !columns.includes(k as ReferenceColumn))) as SupplementFileRow['details'];

/** The export columns `changes` would change. */
function changedColumns(changes: readonly ReturnType<typeof itemChanges>[number][]): SupplementExportColumn[] {
  const changed = new Set<string>();
  for (const c of changes) {
    if (c.type === 'edited') for (const k of Object.keys(c.changes)) changed.add(k === 'keyCompound' ? 'compound' : k);
    else if (c.type === 'moved') changed.add('dosage');
    else if (c.type === 'started' || c.type === 'moved_to_pending') changed.add('status');
  }
  return SUPPLEMENT_EXPORT_COLUMNS.filter((c) => changed.has(c));
}

/** What updating the matched item from `row` sends: the file's columns, less reference text and a mix's ingredients. */
function updateFields(row: SupplementFileRow): Omit<SupplementImportUpdateBody, 'itemId'> {
  const { ingredients, ...details } = withoutReference(row.details, row.fromReference.update);
  return {
    ...details,
    ...(ingredients === undefined || row.mix ? {} : { ingredients }),
    ...(row.doses === undefined ? {} : { doses: row.doses }),
    ...(row.status === undefined ? {} : { status: row.status }),
  };
}

/**
 * Why the reviewed rows can't be imported as decided, or undefined: two rows kept for one product,
 * which would update one item twice (the API refuses it) or add two items of one name.
 */
export function fileImportConflict(rows: readonly SupplementFileRow[], decisions: readonly FileImportDecision[]): string | undefined {
  const kept = new Map<string, number[]>();
  rows.forEach((row, i) => {
    const d = decisions[i];
    // An Update that changes nothing isn't sent, so it can't clash.
    if (d === 'skip' || (d === 'update' && row.unchanged)) return;
    const key = norm(row.name);
    kept.set(key, [...(kept.get(key) ?? []), row.fileRow]);
  });
  const repeated = [...kept.values()].filter((lines) => lines.length > 1);
  if (repeated.length === 0) return undefined;
  return repeated
    .map((lines) => `Lines ${lines.slice(0, -1).join(', ')} and ${lines[lines.length - 1]} name the same product.`)
    .concat(repeated.length === 1 ? 'Set all but one of them to Skip.' : 'For each, set all but one to Skip.')
    .join(' ');
}

/**
 * The import request for the reviewed rows: skipped rows left out, `update` rows as updates
 * (an unchanged one left out and counted as skipped), the rest added. `decisions` has one per row.
 */
export function fileImportBody(rows: readonly SupplementFileRow[], decisions: readonly FileImportDecision[], source: string): SupplementImportBody {
  if (decisions.length !== rows.length) throw new Error(`fileImportBody: ${decisions.length} decisions for ${rows.length} rows`);
  const added: SupplementImportRowBody[] = [];
  const updates: SupplementImportUpdateBody[] = [];
  let skipped = 0;
  rows.forEach((row, i) => {
    // Always defined: the lengths were checked above; the test only narrows the type.
    const d = decisions[i];
    if (d === undefined || d === 'skip' || (d === 'update' && row.match && row.unchanged)) {
      skipped++;
      return;
    }
    if (d === 'update' && row.match) {
      updates.push({ itemId: row.match.id, ...updateFields(row) });
      return;
    }
    const { purpose, shortNote, longNote, links, timing, ...rest } = withoutReference(row.details, row.fromReference.add);
    added.push({
      name: row.name,
      ...(row.catalogKey === undefined ? {} : { catalogKey: row.catalogKey }),
      amount: '',
      timing: timing ?? '',
      ...(purpose === undefined ? {} : { purpose }),
      shortNote: shortNote ?? '',
      longNote: longNote ?? '',
      links: links ?? [],
      doses: row.doses ?? [],
      status: d === 'pending' ? 'pending' : 'active',
      ...rest,
    });
  });
  return { source, rows: added, updates, skipped };
}
