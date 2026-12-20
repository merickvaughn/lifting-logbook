import {
  CustomLiftImportRow,
  ImportedCustomLift,
  customLiftInputOf,
  parseCustomLifts,
  validateCustomLiftImport,
} from '@lifting-logbook/core';
import { CustomLift } from '@lifting-logbook/types';
import { isComplexName, isReservedLiftName } from '../lifts/custom-lift-name';
import { RepositoryBundle } from '../ports/factory';
import { UserDataRows } from '../ports/IUserDataExportRepository';
import { createOnlyHandler, createdRecordUndoBlocker, idsInUse, PlannedCreate } from './create-only-import';
import type { ImportHandler } from './import-handlers';
import { withBuiltInComplexes } from '../lifts/barbell-complex.util';

type LiftDefinition = Pick<CustomLift, 'name' | 'classification' | 'movementProfile' | 'isBodyweightComponent'>;

/** How the Review table shows a lift: `accessory · push, vertical · bodyweight`. */
function describe(lift: LiftDefinition): string {
  const { patterns, jointActions, complexity } = lift.movementProfile;
  return [
    lift.classification,
    ...(patterns.length > 0 ? [patterns.join(', ')] : []),
    ...(jointActions.length > 0 ? [jointActions.join(', ')] : []),
    ...(complexity === 'compound' ? ['multi-joint'] : []),
    ...(lift.isBodyweightComponent ? ['bodyweight'] : []),
  ].join(' · ');
}

const sameList = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((v, i) => v === b[i]);

function sameLift(a: LiftDefinition, b: LiftDefinition): boolean {
  return (
    a.name === b.name &&
    a.classification === b.classification &&
    sameList(a.movementProfile.patterns, b.movementProfile.patterns) &&
    sameList(a.movementProfile.jointActions, b.movementProfile.jointActions) &&
    a.movementProfile.complexity === b.movementProfile.complexity &&
    (a.isBodyweightComponent ?? false) === (b.isBodyweightComponent ?? false)
  );
}

/** The name a custom lift's delta and `excludeKeys` use; the parser has trimmed it already. */
export function customLiftImportKey(row: Pick<CustomLiftImportRow, 'name'>): string {
  return row.name;
}

/** What a commit's pre-image records of a lift it created, for undo to compare against. */
function wroteOf(lift: CustomLift): Record<string, unknown> {
  return {
    name: lift.name,
    classification: lift.classification,
    patterns: lift.movementProfile.patterns,
    jointActions: lift.movementProfile.jointActions,
    complexity: lift.movementProfile.complexity,
    isBodyweightComponent: lift.isBodyweightComponent ?? false,
  };
}

const sameStoredList = (a: readonly string[], b: unknown): boolean => Array.isArray(b) && sameList(a, b);

/**
 * Whether a custom lift is as an import created it: the definition its pre-image's `wrote` holds.
 * Undo leaves one the lifter has changed since.
 */
export function customLiftUnchangedSinceImport(current: CustomLift, wrote: Record<string, unknown>): boolean {
  const expected = wroteOf(current);
  return (
    sameStoredList(current.movementProfile.patterns, wrote['patterns']) &&
    sameStoredList(current.movementProfile.jointActions, wrote['jointActions']) &&
    (['name', 'classification', 'complexity', 'isBodyweightComponent'] as const).every((k) => wrote[k] === expected[k])
  );
}

/**
 * The given custom lift ids that the account's other data names: a set, a max, a goal, a program
 * row, a complex's component, or anything else stored. The custom lifts themselves are left out.
 */
export function customLiftIdsInUse(rows: UserDataRows, ids: readonly string[]): Set<string> {
  return idsInUse(rows, 'customLifts', ids);
}

/**
 * Why undo keeps a lift a custom-lifts import created, or `undefined` to delete it. Besides one
 * deleted or changed since, it keeps one the account's other data now names, such as the sets a
 * later import of the same export resolved to it: deleting it would leave them naming a lift that
 * no longer exists.
 */
export function customLiftUndoBlocker(
  id: string,
  wrote: Record<string, unknown>,
  stored: readonly CustomLift[],
  inUse: ReadonlySet<string>,
): string | undefined {
  return (
    createdRecordUndoBlocker('custom lift', stored.find((l) => l.id === id), (current) =>
      customLiftUnchangedSinceImport(current, wrote),
    ) ?? (inUse.has(id) ? 'custom lift in use since import' : undefined)
  );
}

/**
 * Each custom lift of the file against the account (#1531). A lift is skipped, saying why, when the
 * account already has a custom lift of that name (ignoring case, as the import's lift lookup
 * does), when the file names it twice, or when the name is one the custom-lift API refuses
 * (`custom-lift-name.ts`). One the account already has exactly as the file defines it is skipped
 * silently: that file was imported already.
 */
async function planCustomLifts(
  rows: readonly CustomLiftImportRow[],
  repos: RepositoryBundle,
): Promise<PlannedCreate<ImportedCustomLift>[]> {
  // Deleted (archived) lifts too: creating one's name would bring it back (#1137), which a file
  // shouldn't do behind the lifter's back, and undo couldn't take back (#1293).
  const [stored, complexes] = await Promise.all([
    repos.customLift.list({ includeArchived: true }),
    repos.barbellComplex.list().then(withBuiltInComplexes),
  ]);
  // The same spelling first, since an account can hold `Press` and `press`.
  const byName = new Map(stored.map((l) => [l.name, l]));
  const byLowerName = new Map(stored.map((l) => [l.name.toLowerCase(), l]));
  const created = new Map<string, string>();
  return rows.map((row): PlannedCreate<ImportedCustomLift> => {
    const lift = customLiftInputOf(row);
    const base = { key: customLiftImportKey(row), label: lift.name, after: describe(lift) };
    const lower = lift.name.toLowerCase();
    const existing = byName.get(lift.name) ?? byLowerName.get(lower);
    if (existing?.archivedAt) {
      return {
        delta: { ...base, kind: 'skip', message: `You deleted a custom lift named "${existing.name}", which stays deleted` },
      };
    }
    if (existing) {
      const before = describe(existing);
      return {
        delta: sameLift(existing, lift)
          ? { ...base, kind: 'skip', before }
          : {
              ...base,
              kind: 'skip',
              before,
              message: `You already have a custom lift named "${existing.name}", which is kept as it is`,
            },
      };
    }
    const earlier = created.get(lower);
    if (earlier !== undefined) {
      return { delta: { ...base, kind: 'skip', message: `This file also has a custom lift named "${earlier}", which is imported instead` } };
    }
    if (isReservedLiftName(lift.name)) {
      return { delta: { ...base, kind: 'skip', message: `"${lift.name}" is a built-in lift's name` } };
    }
    if (isComplexName(lift.name, complexes)) {
      return { delta: { ...base, kind: 'skip', message: `"${lift.name}" is a complex's name on this account` } };
    }
    created.set(lower, lift.name);
    return { delta: { ...base, kind: 'create' }, create: lift };
  });
}

/** `custom-lifts.csv` (#1531): custom lifts belong to the lifter, and undo deletes the ones it created. */
export const customLiftsHandler: ImportHandler<CustomLiftImportRow> = createOnlyHandler({
  parse: parseCustomLifts,
  validate: validateCustomLiftImport,
  plan: planCustomLifts,
  async create(input: ImportedCustomLift, repos) {
    const lift = await repos.customLift.create(input);
    // The new lift outranks an alias of the same name, which would otherwise be hidden (#1574).
    await repos.liftAlias.deleteFor({ name: lift.name });
    return { id: lift.id, wrote: wroteOf(lift) };
  },
});
