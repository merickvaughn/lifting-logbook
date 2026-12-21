import {
  NamedLift,
  SavedGroupImportRow,
  buildImportSlotMap,
  groupSavedGroupImportRows,
  parseSavedGroups,
  savedGroupImportKey,
  savedGroupLiftsProblem,
  validateSavedGroupImport,
} from '@lifting-logbook/core';
import { SavedGroup } from '@lifting-logbook/types';
import { storedLiftName, withBuiltInComplexes } from '../lifts/barbell-complex.util';
import { RepositoryBundle } from '../ports/factory';
import { CreateSavedGroupInput } from '../ports/ISavedGroupRepository';
import { createOnlyHandler, createdRecordUndoBlocker, PlannedCreate } from './create-only-import';
import type { ImportHandler } from './import-handlers';
import { complexComponentLiftFor } from './unknown-lifts';

/** What the import does with one saved group of the file; `create` is the group as stored. */
type PlannedSavedGroup = PlannedCreate<CreateSavedGroupInput>;

/** A group as stored, for the preview: its lifts in order. */
const describe = (lifts: readonly string[], customLifts: readonly NamedLift[]): string =>
  lifts.map((lift) => storedLiftName(lift, customLifts)).join(', ');

const sameLifts = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((lift, i) => lift === b[i]);

/**
 * Whether a saved group is as an import created it: the name and lifts its pre-image's `wrote`
 * records. Undo leaves one changed since.
 */
export function savedGroupUnchangedSinceImport(current: SavedGroup, wrote: Record<string, unknown>): boolean {
  const lifts = Array.isArray(wrote['lifts']) ? wrote['lifts'].map(String) : [];
  return current.name === wrote['name'] && sameLifts(current.lifts, lifts);
}

/**
 * Why undo keeps a saved group a groups import created, or `undefined` to delete it: one deleted or
 * changed since. Nothing else stores a saved group's id, so none is kept for being in use.
 */
export function savedGroupUndoBlocker(id: string, wrote: Record<string, unknown>, stored: readonly SavedGroup[]): string | undefined {
  return createdRecordUndoBlocker('saved group', stored.find((g) => g.id === id), (current) =>
    savedGroupUnchangedSinceImport(current, wrote),
  );
}

/**
 * Each saved group of the file against the account (#1742), as `planComplexes` plans complexes. A
 * lift resolves to a catalog lift or one of the account's custom lifts by name, as the API resolves
 * it, or through one of the lifter's aliases. A group is skipped, saying why, when its name is one
 * of the account's saved groups' or complexes' (ignoring case), or the file's own earlier group's,
 * when a lift it names isn't on the account, which Review maps (`liftNames`), or when its lifts as
 * resolved name one lift twice. A name taken by a group of the same lifts is skipped silently: that
 * file was imported already.
 */
async function planSavedGroups(rows: readonly SavedGroupImportRow[], repos: RepositoryBundle): Promise<PlannedSavedGroup[]> {
  const [allCustomLifts, aliases, stored, complexes] = await Promise.all([
    repos.customLift.list({ includeArchived: true }),
    repos.liftAlias.list(),
    repos.savedGroup.list(),
    repos.barbellComplex.list().then(withBuiltInComplexes),
  ]);
  // Names resolve against live lifts; a stored group's member deleted since is still named (#2568).
  const customLifts = allCustomLifts.filter((lift) => !lift.archivedAt);
  const slotMap = buildImportSlotMap(customLifts, aliases);
  const byName = new Map<string, SavedGroup>(stored.map((g) => [g.name, g]));
  const byLowerName = new Map<string, SavedGroup>(stored.map((g) => [g.name.toLowerCase(), g]));
  const created = new Map<string, string>();
  return groupSavedGroupImportRows(rows).map(({ name, lifts }): PlannedSavedGroup => {
    const key = savedGroupImportKey(name);
    const resolved = lifts.map((lift) => complexComponentLiftFor(lift, customLifts, slotMap));
    const unknown = [...new Set(lifts.filter((_, i) => resolved[i] === undefined))];
    const known = resolved.filter((lift): lift is string => lift !== undefined);
    const base = { key, label: name, after: lifts.join(', ') };
    const existing = byName.get(name) ?? byLowerName.get(name.toLowerCase());
    const earlier = created.get(name.toLowerCase());
    if (existing) {
      const before = describe(existing.lifts, allCustomLifts);
      return {
        delta:
          unknown.length === 0 && sameLifts(existing.lifts, known)
            ? { ...base, kind: 'skip', before }
            : { ...base, kind: 'skip', before, message: `You already have a superset or circuit named "${existing.name}", which is kept as it is` },
      };
    }
    if (earlier !== undefined) {
      return { delta: { ...base, kind: 'skip', message: `This file also has a superset or circuit named "${earlier}", which is imported instead` } };
    }
    const complex = complexes.find((c) => c.name.toLowerCase() === name.toLowerCase());
    if (complex) {
      return { delta: { ...base, kind: 'skip', message: `You already have a complex named "${complex.name}"` } };
    }
    if (unknown.length > 0) {
      return {
        unknownLifts: unknown,
        delta: {
          ...base,
          kind: 'skip',
          message: `This account has no lift named ${unknown.map((l) => `"${l}"`).join(', ')}. Pick the lift it is above, or exclude this group`,
        },
      };
    }
    // Only once lifts resolve is a repeat known: two spellings, an alias, or a lift Review mapped
    // onto one already in the group can be one lift, so the validator leaves this check here and a
    // repeat skips just this group (#1742).
    const problem = savedGroupLiftsProblem(known, (lift) => storedLiftName(lift, customLifts));
    if (problem !== undefined) return { delta: { ...base, kind: 'skip', message: problem } };
    created.set(name.toLowerCase(), name);
    return { delta: { ...base, kind: 'create' }, create: { name, lifts: known } };
  });
}

/**
 * `groups.csv` (#1742), as `complexesHandler` imports `complexes.csv`. Saved groups belong to the
 * lifter, so the program the import is made in only files its batch for undo. A commit creates the
 * groups the preview shows as new and leaves the rest; its pre-image keys each created group by id,
 * which undo deletes.
 */
export const savedGroupsHandler: ImportHandler<SavedGroupImportRow> = createOnlyHandler({
  parse: parseSavedGroups,
  validate: validateSavedGroupImport,
  plan: planSavedGroups,
  async create(input: CreateSavedGroupInput, repos) {
    const group = await repos.savedGroup.create(input);
    return { id: group.id, wrote: { name: group.name, lifts: group.lifts } };
  },
});
