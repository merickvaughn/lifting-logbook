import {
  type EquipmentImportRow,
  type PreImageEntry,
  type ValidEquipmentRow,
  parseEquipment,
  validateEquipmentImport,
} from '@lifting-logbook/core';
import type { EquipmentItem, ImportDelta } from '@lifting-logbook/types';
import { EQUIPMENT_ITEMS, readStoredEquipment } from '@lifting-logbook/types/values';
import type { RepositoryBundle } from '../ports/factory';
import type { ImportHandler } from './import-handlers';

/** The pre-image's one key: the list is stored, and undone, whole. */
const LIST_KEY = 'Equipment';

const labelOf = new Map(EQUIPMENT_ITEMS.map(({ id, label }) => [id, label]));

/** A row's identity in an import: its item's label, which the preview shows and `excludeKeys` names. */
export function equipmentImportKey(item: EquipmentItem): string {
  return labelOf.get(item) ?? item;
}

const shown = (have: boolean): string => (have ? 'Have it' : 'Don’t have it');

/**
 * What each row would change. With no saved list every row is new: saving the first list is itself
 * a change, even for an item the lifter has.
 */
function deltasFor(rows: readonly ValidEquipmentRow[], stored: readonly EquipmentItem[] | null): ImportDelta[] {
  return rows.map(({ item, have }) => {
    const key = equipmentImportKey(item);
    const delta = { key, label: key, after: shown(have) };
    if (stored === null) return { ...delta, kind: 'create' };
    const before = stored.includes(item);
    return { ...delta, kind: before === have ? 'skip' : 'update', before: shown(before) };
  });
}

/**
 * The list once `rows` are laid over it. An item no row names stays as it was, which with no saved
 * list means the lifter has it: an older file, or a row Review excluded, never says otherwise.
 */
function withRows(rows: readonly ValidEquipmentRow[], stored: readonly EquipmentItem[] | null): EquipmentItem[] {
  const have = new Set(stored ?? EQUIPMENT_ITEMS.map(({ id }) => id));
  for (const row of rows) {
    if (row.have) have.add(row.item);
    else have.delete(row.item);
  }
  return EQUIPMENT_ITEMS.map(({ id }) => id).filter((id) => have.has(id));
}

/**
 * `equipment.csv` (#2287): the lifter's own list, so the program the import is made in only files
 * its batch for undo.
 */
export const equipmentHandler: ImportHandler<EquipmentImportRow> = {
  parse: parseEquipment,
  validate: validateEquipmentImport,
  async preview(valid, _program, repos) {
    const deltas = deltasFor(valid as ValidEquipmentRow[], await repos.userSettings.getEquipment());
    const count = (kind: ImportDelta['kind']) => deltas.filter((d) => d.kind === kind).length;
    return { creates: count('create'), updates: count('update'), skips: count('skip'), unresolved: 0, deltas };
  },
  async commit(valid, _program, repos) {
    const rows = valid as ValidEquipmentRow[];
    const stored = await repos.userSettings.getEquipment();
    const deltas = deltasFor(rows, stored);
    const count = (kind: ImportDelta['kind']) => deltas.filter((d) => d.kind === kind).length;
    const counts = { created: count('create'), updated: count('update'), skipped: count('skip') };
    if (counts.created + counts.updated === 0) return { ...counts, preImage: {} };
    const next = withRows(rows, stored);
    await repos.userSettings.setEquipment(next);
    const entry: PreImageEntry =
      stored === null
        ? { kind: 'created', wrote: { equipment: next } }
        : { kind: 'updated', before: { equipment: stored }, wrote: { equipment: next } };
    return { ...counts, preImage: { [LIST_KEY]: entry } };
  },
};

/**
 * Puts back the list an import replaced, or no list if there was none. Returns why it was kept, or
 * null once undone: a list the lifter has changed since is theirs.
 */
export async function undoEquipmentImport(
  repos: Pick<RepositoryBundle, 'userSettings'>,
  entry: PreImageEntry,
): Promise<string | null> {
  const current = await repos.userSettings.getEquipment();
  const wrote = readStoredEquipment(entry.wrote['equipment']);
  if (JSON.stringify(current) !== JSON.stringify(wrote)) return 'equipment changed after import';
  await repos.userSettings.setEquipment(readStoredEquipment(entry.before?.['equipment']));
  return null;
}
