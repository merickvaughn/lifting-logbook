import {
  ComplexImportRow,
  NamedLift,
  buildImportSlotMap,
  complexImportKey,
  complexLift,
  groupComplexImportRows,
  lookupLift,
  parseComplexes,
  validateComplexImport,
} from '@lifting-logbook/core';
import { BarbellComplex, ComplexComponent, ComplexInterval } from '@lifting-logbook/types';
import { firstByName, isBuiltIn, isLiftName, storedLiftName, withBuiltInComplexes } from '../lifts/barbell-complex.util';
import { RepositoryBundle } from '../ports/factory';
import { CreateBarbellComplexInput } from '../ports/IBarbellComplexRepository';
import { UserDataRows } from '../ports/IUserDataExportRepository';
import { createOnlyHandler, createdRecordUndoBlocker, idsInUse, PlannedCreate } from './create-only-import';
import type { ImportHandler } from './import-handlers';
import { complexComponentLiftFor } from './unknown-lifts';

/** What the import does with one complex of the file; `create` is the complex as stored. */
type PlannedComplex = PlannedCreate<CreateBarbellComplexInput>;

/**
 * A complex for the preview: its components, then its timing and own max when it has them. `nameOf`
 * names a component's lift: the file's lift as written for the complex the file brings, or
 * {@link storedLiftName} for the account's own, so a deleted custom lift keeps its name (#2568).
 */
function describe(
  { components, interval, trainingMax }: Omit<CreateBarbellComplexInput, 'name'>,
  nameOf: (lift: string) => string,
): string {
  return [
    components.map(({ lift, reps }) => `${nameOf(lift)} × ${reps}`).join(', '),
    ...(interval ? [`${interval.workSeconds} s work, ${interval.restSeconds} s rest, ${interval.rounds} rounds`] : []),
    ...(trainingMax !== null ? [`training max ${trainingMax} lbs`] : []),
  ].join('; ');
}

const sameComponents = (a: readonly ComplexComponent[], b: readonly ComplexComponent[]): boolean =>
  a.length === b.length && a.every((c, i) => c.lift === b[i]?.lift && c.reps === b[i]?.reps);

const sameInterval = (a: ComplexInterval | null, b: ComplexInterval | null): boolean =>
  a === null || b === null
    ? a === b
    : a.workSeconds === b.workSeconds && a.restSeconds === b.restSeconds && a.rounds === b.rounds;

/**
 * Whether a complex is as an import created it: the name, components, timing and own max its
 * pre-image's `wrote` records (#1558, #1571). A pre-image from before the import wrote the timing
 * and max has neither, as the complex it created had neither. Undo leaves one changed since.
 */
export function complexUnchangedSinceImport(current: BarbellComplex, wrote: Record<string, unknown>): boolean {
  const components = Array.isArray(wrote['components']) ? (wrote['components'] as ComplexComponent[]) : [];
  const wroteInterval = wrote['interval'];
  const interval = typeof wroteInterval === 'object' && wroteInterval !== null ? (wroteInterval as ComplexInterval) : null;
  const trainingMax = typeof wrote['trainingMax'] === 'number' ? wrote['trainingMax'] : null;
  return (
    current.name === wrote['name'] &&
    sameComponents(current.components, components) &&
    sameInterval(current.interval, interval) &&
    current.trainingMax === trainingMax
  );
}

/**
 * The given complex ids that the account's other data names: a program row's `complex:<id>`
 * (`complexLift`), or the bare id anywhere else stored. The complexes themselves are left out.
 */
export function complexIdsInUse(rows: UserDataRows, ids: readonly string[]): Set<string> {
  return idsInUse(rows, 'barbellComplexes', ids, (id) => [id, complexLift(id)]);
}

/**
 * Why undo keeps a complex a complexes import created, or `undefined` to delete it (#1547). Besides
 * one deleted or changed since, it keeps one the account's other data now names, such as a program
 * row a later import of the same export planned it with: deleting it would leave that row naming a
 * complex that no longer exists.
 */
export function complexUndoBlocker(
  id: string,
  wrote: Record<string, unknown>,
  stored: readonly BarbellComplex[],
  inUse: ReadonlySet<string>,
): string | undefined {
  return (
    createdRecordUndoBlocker('complex', stored.find((c) => c.id === id), (current) =>
      complexUnchangedSinceImport(current, wrote),
    ) ?? (inUse.has(id) ? 'complex in use since import' : undefined)
  );
}

/**
 * The components as stored on this account, and the lifts the account doesn't have. A lift resolves
 * as the complex editor resolves it, else through the lifter's aliases in `slotMap` (#1575).
 */
function resolveComponents(
  components: readonly ComplexComponent[],
  customLifts: readonly NamedLift[],
  slotMap: Readonly<Record<string, string>>,
): { stored: ComplexComponent[]; unknown: string[] } {
  const stored: ComplexComponent[] = [];
  const unknown: string[] = [];
  for (const { lift, reps } of components) {
    const resolved = complexComponentLiftFor(lift, customLifts, slotMap);
    if (resolved === undefined) unknown.push(lift);
    else stored.push({ lift: resolved, reps });
  }
  return { stored, unknown: [...new Set(unknown)] };
}

/**
 * Each complex of the file against the account (#1514). A component's lift resolves to a catalog
 * lift or one of the account's custom lifts by name, as the complex editor resolves it, or through
 * one of the lifter's aliases (#1575). A complex is skipped, saying why, when its name is a lift's
 * or one of the account's complexes' or saved groups' (ignoring case, #1506, #1742), or the file's
 * own earlier complex's,
 * or when a lift it names isn't on the account, so one complex can't fail the import. Review maps
 * such a lift (`liftNames`), which the commit applies before this runs. The account's complex of
 * the same spelling is matched first, so a re-import of an account holding `Bear` and `bear` finds
 * each. A name taken by an identical complex, timing and own max included (#1558), is skipped
 * silently: that file was imported already.
 */
async function planComplexes(rows: readonly ComplexImportRow[], repos: RepositoryBundle): Promise<PlannedComplex[]> {
  const [allCustomLifts, aliases, stored, groups] = await Promise.all([
    repos.customLift.list({ includeArchived: true }),
    repos.liftAlias.list(),
    repos.barbellComplex.list().then(withBuiltInComplexes),
    repos.savedGroup.list(),
  ]);
  // Names resolve against live lifts; a stored complex's component deleted since is still named (#2568).
  const customLifts = allCustomLifts.filter((lift) => !lift.archivedAt);
  const slotMap = buildImportSlotMap(customLifts, aliases);
  const { exact: byName, lower: byLowerName } = firstByName(stored);
  const created = new Map<string, string>();
  return groupComplexImportRows(rows).map(({ name, components, interval, trainingMax }): PlannedComplex => {
    const key = complexImportKey(name);
    const { stored: resolved, unknown } = resolveComponents(components, customLifts, slotMap);
    const after = describe({ components, interval, trainingMax }, (lift) => lookupLift(lift, customLifts).custom?.name ?? lift);
    const base = { key, label: name, after };
    const existing = byName.get(name) ?? byLowerName.get(name.toLowerCase());
    const earlier = created.get(name.toLowerCase());
    if (existing && isBuiltIn(existing)) {
      // A built-in's name (#1818) can't be taken by an imported complex.
      return { delta: { ...base, kind: 'skip', message: `"${existing.name}" is the name of a complex that comes with the app; rename it in the file to import it` } };
    }
    if (existing) {
      const before = describe(existing, (lift) => storedLiftName(lift, allCustomLifts));
      const identical =
        unknown.length === 0 &&
        sameComponents(existing.components, resolved) &&
        sameInterval(existing.interval, interval) &&
        existing.trainingMax === trainingMax;
      return {
        delta: identical
          ? { ...base, kind: 'skip', before }
          : { ...base, kind: 'skip', before, message: `You already have a complex named "${existing.name}", which is kept as it is` },
      };
    }
    if (earlier !== undefined) {
      return { delta: { ...base, kind: 'skip', message: `This file also has a complex named "${earlier}", which is imported instead` } };
    }
    if (isLiftName(name, customLifts)) {
      return { delta: { ...base, kind: 'skip', message: `"${name}" is a lift's name on this account` } };
    }
    const group = groups.find((g) => g.name.toLowerCase() === name.toLowerCase());
    if (group) {
      return { delta: { ...base, kind: 'skip', message: `You already have a superset or circuit named "${group.name}"` } };
    }
    if (unknown.length > 0) {
      return {
        unknownLifts: unknown,
        delta: {
          ...base,
          kind: 'skip',
          message: `This account has no lift named ${unknown.map((l) => `"${l}"`).join(', ')}. Pick the lift it is above, or exclude this complex`,
        },
      };
    }
    created.set(name.toLowerCase(), name);
    return { delta: { ...base, kind: 'create' }, create: { name, components: resolved, interval, trainingMax } };
  });
}

/**
 * `complexes.csv` (#1514). Complexes belong to the lifter, so the program the import is made in
 * only files its batch for undo. A commit creates the complexes the preview shows as new and leaves
 * the rest; its pre-image keys each created complex by id, which undo deletes.
 */
export const complexesHandler: ImportHandler<ComplexImportRow> = createOnlyHandler({
  parse: parseComplexes,
  validate: validateComplexImport,
  plan: planComplexes,
  async create(input: CreateBarbellComplexInput, repos) {
    const complex = await repos.barbellComplex.create(input);
    const { name, components, interval, trainingMax } = complex;
    return { id: complex.id, wrote: { name, components, interval, trainingMax } };
  },
});
