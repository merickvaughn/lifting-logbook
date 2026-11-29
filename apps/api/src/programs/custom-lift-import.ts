import {
  CustomLiftImportRow,
  ImportPreImage,
  ImportedCustomLift,
  canonicalAliasFor,
  complexIdOf,
  customLiftInputOf,
  parseCustomLifts,
  validateCustomLiftImport,
} from '@lifting-logbook/core';
import { CustomLift, ImportDelta, ImportPreview } from '@lifting-logbook/types';
import { RepositoryBundle } from '../ports/factory';
import type { ImportHandler } from './import-handlers';

/** What the import does with one custom lift of the file. */
interface PlannedCustomLift {
  delta: ImportDelta;
  /** Set when the lift is created. */
  create?: ImportedCustomLift;
}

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

/** The key a custom lift's delta and `excludeKeys` use: its name, trimmed. */
export function customLiftImportKey(row: Pick<CustomLiftImportRow, 'name'>): string {
  return row.name.trim();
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
 * Each custom lift of the file against the account (#1531). A lift is skipped, saying why, when the
 * account already has a custom lift of that name (ignoring case, as the import's lift lookup
 * does), when the file names it twice, or when the name is one the custom-lift API refuses: a
 * built-in lift's, a `complex:` row's, or one of the account's complexes'. One the account already
 * has exactly as the file defines it is skipped silently: that file was imported already.
 */
async function planCustomLifts(
  rows: readonly CustomLiftImportRow[],
  repos: RepositoryBundle,
): Promise<PlannedCustomLift[]> {
  const [stored, complexes] = await Promise.all([repos.customLift.list(), repos.barbellComplex.list()]);
  // The same spelling first, since an account can hold `Press` and `press`.
  const byName = new Map(stored.map((l) => [l.name, l]));
  const byLowerName = new Map(stored.map((l) => [l.name.toLowerCase(), l]));
  const complexNames = new Set(complexes.map((c) => c.name.toLowerCase()));
  const created = new Map<string, string>();
  return rows.map((row): PlannedCustomLift => {
    const key = customLiftImportKey(row);
    // Validated rows only reach here, so this is always defined.
    const lift = customLiftInputOf(row);
    if (!lift) return { delta: { key, label: key, kind: 'skip', message: 'This row is not a custom lift' } };
    const base = { key, label: lift.name, after: describe(lift) };
    const lower = lift.name.toLowerCase();
    const existing = byName.get(lift.name) ?? byLowerName.get(lower);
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
    if (canonicalAliasFor(lift.name) !== undefined || complexIdOf(lift.name) !== undefined) {
      return { delta: { ...base, kind: 'skip', message: `"${lift.name}" is a built-in lift's name` } };
    }
    if (complexNames.has(lower)) {
      return { delta: { ...base, kind: 'skip', message: `"${lift.name}" is a complex's name on this account` } };
    }
    created.set(lower, lift.name);
    return { delta: { ...base, kind: 'create' }, create: lift };
  });
}

/**
 * `custom-lifts.csv` (#1531). Custom lifts belong to the lifter, so the program the import is made
 * in only files its batch for undo. A commit creates the lifts the preview shows as new and leaves
 * the rest; its pre-image keys each created lift by id, which undo deletes.
 */
export const customLiftsHandler: ImportHandler<CustomLiftImportRow> = {
  parse: parseCustomLifts,
  validate: validateCustomLiftImport,
  async preview(valid, _program, repos): Promise<ImportPreview> {
    const deltas = (await planCustomLifts(valid, repos)).map((p) => p.delta);
    const count = (kind: ImportDelta['kind']) => deltas.filter((d) => d.kind === kind).length;
    return { creates: count('create'), updates: 0, skips: count('skip'), unresolved: 0, deltas };
  },
  async commit(valid, _program, repos) {
    const planned = await planCustomLifts(valid, repos);
    const preImage: ImportPreImage = {};
    for (const { create } of planned) {
      if (!create) continue;
      const lift = await repos.customLift.create(create);
      preImage[lift.id] = { kind: 'created', wrote: wroteOf(lift) };
    }
    const created = Object.keys(preImage).length;
    return { created, updated: 0, skipped: planned.length - created, preImage };
  },
};
