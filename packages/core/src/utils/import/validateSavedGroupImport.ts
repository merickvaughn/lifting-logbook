import type { ImportError } from '@lifting-logbook/types';
import { IMPORT_ERROR_FIELD_LIFT, SAVED_GROUP_LIMITS } from '@lifting-logbook/types/values';
import { savedGroupSizeProblem } from '../../services/sets/savedGroups';
import { SavedGroupImportRow } from '../parser/parseSavedGroups';

/** A saved superset or circuit as a `groups.csv` file defines it: its name and its lifts in order. */
export interface ImportedSavedGroup {
  name: string;
  lifts: string[];
}

/**
 * A saved group's identity in an import: its name as written, trimmed, as `complexImportKey` keys a
 * complex. It is the preview delta's `key`, and so what `excludeKeys` names.
 */
export function savedGroupImportKey(name: string): string {
  return name.trim();
}

/** A group of the file: its name as first spelled, its first row, and its rows with their 1-based numbers. */
interface FileGroup {
  name: string;
  first: number;
  rows: { row: number; r: SavedGroupImportRow }[];
}

/** The file's groups by `savedGroupImportKey`, in the order the file first names each. */
function membersOf(rows: readonly SavedGroupImportRow[]): Map<string, FileGroup> {
  const groups = new Map<string, FileGroup>();
  rows.forEach((r, i) => {
    if (!r.group) return;
    const key = savedGroupImportKey(r.group);
    const group = groups.get(key) ?? { name: r.group, first: i + 1, rows: [] };
    group.rows.push({ row: i + 1, r });
    groups.set(key, group);
  });
  return groups;
}

/**
 * Validates `groups.csv` rows (#1742), collecting every error, as `validateComplexImport` does.
 * Row numbers are 1-based and exclude the header. A row needs a name within
 * `SAVED_GROUP_LIMITS.MAX_NAME_LENGTH`, a whole `Position` of 1 or more, and a lift. Rows are
 * grouped by name, each position once, and a group must have a size `savedGroupSizeProblem`
 * accepts. Every row of a group that fails is an error, so no half of one is kept.
 *
 * Whether each lift exists, whether the account already uses the name, and whether the group names
 * one lift twice depend on the account, so the API's plan reports those instead, skipping just that
 * group. A repeat is only known once lifts resolve: two spellings, an alias, or a lift Review maps
 * onto one already in the group can make one lift of two, and refusing the repeat here, before
 * Review's mapping and the group's exclusion apply, would reject the whole file.
 */
export function validateSavedGroupImport(rows: SavedGroupImportRow[]): {
  valid: SavedGroupImportRow[];
  errors: ImportError[];
} {
  const errors: ImportError[] = [];
  const rowOk = rows.map((r, i) => {
    const row = i + 1;
    const before = errors.length;
    if (!r.group) {
      errors.push({ row, field: 'group', code: 'saved-group-name-invalid', message: 'Saved Group is empty' });
    } else if (r.group.length > SAVED_GROUP_LIMITS.MAX_NAME_LENGTH) {
      errors.push({
        row,
        field: 'group',
        code: 'saved-group-name-invalid',
        message: `Saved Group is longer than ${SAVED_GROUP_LIMITS.MAX_NAME_LENGTH} characters`,
      });
    }
    if (!Number.isInteger(r.position) || r.position < 1) {
      errors.push({ row, field: 'position', code: 'saved-group-lifts-invalid', message: 'Position must be a whole number from 1' });
    }
    if (!r.lift) errors.push({ row, field: IMPORT_ERROR_FIELD_LIFT, code: 'lift-empty', message: 'lift is empty' });
    return errors.length === before;
  });

  const badGroup = new Set<string>();
  for (const [key, { name, first, rows: members }] of membersOf(rows)) {
    const seen = new Set<number>();
    for (const { row, r } of members) {
      if (seen.has(r.position)) {
        badGroup.add(key);
        errors.push({
          row,
          field: 'position',
          code: 'saved-group-lifts-invalid',
          message: `Saved group "${name}" has position ${r.position} twice`,
        });
      }
      seen.add(r.position);
    }
    const problem = savedGroupSizeProblem(members.length);
    if (problem !== undefined) {
      badGroup.add(key);
      errors.push({ row: first, field: IMPORT_ERROR_FIELD_LIFT, code: 'saved-group-lifts-invalid', message: `Saved group "${name}": ${problem}` });
    }
    if (members.some(({ row }) => rowOk[row - 1] !== true)) badGroup.add(key);
  }

  const valid = rows.filter((r, i) => rowOk[i] && !badGroup.has(savedGroupImportKey(r.group)));
  return { valid, errors: errors.sort((a, b) => a.row - b.row) };
}

/**
 * Valid rows as saved groups, in the order the file first names each, with lifts in `Position`
 * order. A group takes the first row's spelling of its name.
 */
export function groupSavedGroupImportRows(rows: readonly SavedGroupImportRow[]): ImportedSavedGroup[] {
  return [...membersOf(rows).values()].map(({ name, rows: members }) => ({
    name,
    lifts: [...members].sort((a, b) => a.r.position - b.r.position).map(({ r }) => r.lift),
  }));
}
