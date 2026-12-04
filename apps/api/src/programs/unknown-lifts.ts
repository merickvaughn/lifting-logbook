import { LIFT_CATALOG, NamedLift, buildImportSlotMap, complexIdOf, liftIdFor } from '@lifting-logbook/core';
import { ImportDelta, ImportError, ImportKind, ImportUnknownLift, IMPORT_ERROR_FIELD_LIFT } from '@lifting-logbook/types';
import { complexComponentLift } from '../lifts/barbell-complex.util';
import { RepositoryBundle } from '../ports/factory';
import { MAX_IMPORT_ROWS, parseStringRecordField } from './import-file.util';

/**
 * The import kinds whose lift names the account doesn't know Review maps by spelling (#1575). Lift
 * records and training maxes map theirs row by row (`liftOverrides`) and in the max list.
 */
export type LiftNameKind = Extract<ImportKind, 'program-spec' | 'complexes' | 'strength-goals'>;
export const LIFT_NAME_KINDS: ReadonlySet<ImportKind> = new Set<LiftNameKind>(['program-spec', 'complexes', 'strength-goals']);
export const isLiftNameKind = (kind: ImportKind): kind is LiftNameKind => LIFT_NAME_KINDS.has(kind);

const has = (map: Readonly<Record<string, string>>, name: string): boolean =>
  Object.prototype.hasOwnProperty.call(map, name);

/** A row's lift as the file writes it. A file with no `Lift` column parses it as `undefined`. */
const liftOf = (row: { lift?: unknown }): string => String(row.lift ?? '').trim();

const CATALOG_NAMES: ReadonlyMap<string, string> = new Map(LIFT_CATALOG.map((lift) => [lift.id, lift.name]));

/**
 * What a lift name resolves against (#1575): the import slot map, which includes the lifter's custom
 * lifts and aliases, the custom lifts, and for a program spec the lifts its spec already stores.
 */
export interface LiftNameContext {
  slotMap: Readonly<Record<string, string>>;
  customLifts: readonly NamedLift[];
  /**
   * Program spec only: the lifts the program's spec stores. A row naming one is kept as written,
   * since the spec's natural key includes the lift: resolving a spelling stored before #1575 would
   * add a second row beside it rather than update it.
   */
  stored?: ReadonlySet<string>;
}

/** Reads what a `kind` file's lift names resolve against; `program` is read for a program spec. */
export async function liftNameContext(kind: LiftNameKind, repos: RepositoryBundle, program: string): Promise<LiftNameContext> {
  const [customLifts, aliases, spec] = await Promise.all([
    repos.customLift.list(),
    repos.liftAlias.list(),
    kind === 'program-spec' ? repos.liftingProgramSpec.getProgramSpec(program) : Promise.resolve([]),
  ]);
  return {
    slotMap: buildImportSlotMap(customLifts, aliases),
    customLifts,
    ...(kind === 'program-spec' ? { stored: storedLifts(spec) } : {}),
  };
}

/** The lifts a program's spec stores, as `LiftNameContext.stored` takes them. */
export const storedLifts = (spec: readonly { lift: string }[]): ReadonlySet<string> => new Set(spec.map(liftOf));

/**
 * How a program row or complex component stores a lift that its file named by an alias, or that
 * Review mapped (#1575), given what the import slot map resolves it to: a catalog lift by its
 * display name, which is what a plan, the complexes editor and a file naming the lift use (import
 * resolves some names to the catalog id), and anything else as resolved, such as a custom lift's id
 * or a preset's per-entry alias. Both routes go through this, so a second import of a file whose
 * spelling was remembered stores the same lift.
 */
export function programSpecLift(resolved: string): string {
  return CATALOG_NAMES.get(resolved) ?? resolved;
}

/**
 * The lift a complex component called `name` is stored as, or `undefined` when it names no lift:
 * as the complex editor resolves it (`complexComponentLift`), else through the lifter's aliases in
 * `slotMap`, the import slot map (#1575).
 */
export function complexComponentLiftFor(
  name: string,
  customLifts: readonly NamedLift[],
  slotMap: Readonly<Record<string, string>>,
): string | undefined {
  return (
    complexComponentLift(name, customLifts) ??
    (has(slotMap, name) ? complexComponentLift(programSpecLift(slotMap[name] as string), customLifts) : undefined)
  );
}

/**
 * Whether a lift name, as a `kind` file writes it, names a lift on the account. A program row naming
 * a complex counts, since whether the account has it is the complex rows' own check (#1514), and so
 * does a lift the program's spec already stores.
 */
export function knowsLift(kind: LiftNameKind, lift: string, context: LiftNameContext): boolean {
  const name = lift.trim();
  switch (kind) {
    case 'complexes':
      return complexComponentLiftFor(name, context.customLifts, context.slotMap) !== undefined;
    case 'program-spec':
      return complexIdOf(name) !== undefined || has(context.slotMap, name) || (context.stored?.has(name) ?? false);
    case 'strength-goals':
      return has(context.slotMap, name);
  }
}

/**
 * The program-spec rows with a lift named by one of the lifter's aliases stored as that lift
 * (`programSpecLift`). `written` is the context without aliases: a row naming a lift as written, a
 * complex, or a lift the spec stores is kept as it is, as before #1575, and so is a name nothing
 * knows.
 */
export function withAliasedProgramLifts<R extends { lift: string }>(rows: R[], written: LiftNameContext, context: LiftNameContext): R[] {
  return rows.map((r) => {
    const lift = liftOf(r);
    if (knowsLift('program-spec', lift, written) || !has(context.slotMap, lift)) return r;
    return { ...r, lift: programSpecLift(context.slotMap[lift] as string) };
  });
}

/**
 * Each row whose lift the account doesn't know and `liftNames` maps, as Review's choice for that
 * spelling (#1575): what the import slot map resolves the chosen lift to, stored as a goal stores it
 * or, for a program row or complex component, through `programSpecLift`. A row naming a lift the
 * account knows is left as it is. `mapped` holds the 1-based positions of the rows it changed.
 *
 * A choice that names no lift, such as a custom lift deleted since Preview, is an error on each row
 * that uses its spelling, so the wizard refreshes its custom lifts and Review asks again.
 */
export function withLiftNames<R extends { lift: unknown }>(
  rows: R[],
  liftNames: Readonly<Record<string, string>>,
  kind: LiftNameKind,
  context: LiftNameContext,
): { rows: R[]; mapped: ReadonlySet<number>; errors: ImportError[] } {
  const mapped = new Set<number>();
  const errors: ImportError[] = [];
  if (Object.keys(liftNames).length === 0) return { rows, mapped, errors };
  const store = kind === 'strength-goals' ? (resolved: string) => resolved : programSpecLift;
  const mappedRows = rows.map((r, i) => {
    const spelling = liftOf(r);
    if (spelling === '' || !has(liftNames, spelling) || knowsLift(kind, spelling, context)) return r;
    const lift = liftNames[spelling] as string;
    if (!has(context.slotMap, lift)) {
      errors.push({
        row: i + 1,
        field: IMPORT_ERROR_FIELD_LIFT,
        code: 'UNRECOGNIZED_LIFT',
        message: `The lift picked for "${spelling}" isn't on this account any more. Pick it again at Review.`,
      });
      return r;
    }
    mapped.add(i + 1);
    return { ...r, lift: store(context.slotMap[lift] as string) };
  });
  return { rows: mappedRows, mapped, errors };
}

/**
 * The lift names of a program spec's or goal file's rows that the account doesn't know, each once in
 * file order, with the preview deltas whose rows use it (#1575). A row's delta is the one at its
 * position, which is why `rows` must be the rows the preview was built from.
 */
export function unknownLiftsOf(
  kind: Exclude<LiftNameKind, 'complexes'>,
  rows: readonly { lift: string }[],
  deltas: readonly ImportDelta[],
  context: LiftNameContext,
): ImportUnknownLift[] {
  const keyAt = new Map(deltas.flatMap((d) => (d.rowIndex === undefined ? [] : [[d.rowIndex, d.key] as const])));
  const keys = new Map<string, Set<string>>();
  rows.forEach((r, i) => {
    const spelling = liftOf(r);
    if (spelling === '' || knowsLift(kind, spelling, context)) return;
    const key = keyAt.get(i + 1);
    const spelled = keys.get(spelling) ?? new Set<string>();
    if (key !== undefined) spelled.add(key);
    keys.set(spelling, spelled);
  });
  return [...keys].map(([spelling, spelled]) => ({ spelling, keys: [...spelled] }));
}

/**
 * The commit's row check for a program-spec or strength-goal file (#1575): each row naming a lift
 * the account doesn't know, which Review maps or excludes. Before #1575 such a row was stored as
 * written, under a name no training max or history reaches. `row` is the row's position in `rows`.
 * A row with no lift is the validator's `LIFT_EMPTY`.
 */
export function unknownLiftErrors(
  kind: Exclude<LiftNameKind, 'complexes'>,
  rows: readonly { lift?: unknown }[],
  context: LiftNameContext,
): ImportError[] {
  return rows.flatMap((r, i): ImportError[] => {
    const lift = liftOf(r);
    return lift === '' || knowsLift(kind, lift, context)
      ? []
      : [
          {
            row: i + 1,
            field: IMPORT_ERROR_FIELD_LIFT,
            code: 'UNRECOGNIZED_LIFT',
            message: `No lift is named "${lift}". Pick the lift it is at Review, or exclude the row.`,
          },
        ];
  });
}

/**
 * Goals Review mapped onto a lift another row of the file also sets a goal for (#1575). Goals keep
 * one per lift, first row first, so one of them would be dropped, or two stored under two spellings
 * of one lift. The preview reports a file's own spellings of one lift (#1169), but a mapped row's
 * lift is only known at the commit. Rows written the same way aren't a clash, as #1169 has it.
 * `spellings[i]` is how the file wrote `goals[i]`'s lift; `row` is the position in `goals`.
 */
export function mappedGoalClashes(
  goals: readonly { lift: string }[],
  spellings: readonly string[],
  isMapped: (index: number) => boolean,
): ImportError[] {
  return goals.flatMap((goal, i): ImportError[] => {
    if (!isMapped(i)) return [];
    const id = liftIdFor(goal.lift);
    const other = goals.findIndex((g, j) => j !== i && spellings[j] !== spellings[i] && liftIdFor(g.lift) === id);
    if (other < 0) return [];
    return [
      {
        row: i + 1,
        field: IMPORT_ERROR_FIELD_LIFT,
        code: 'GOAL_LIFT_DUPLICATE',
        message: `The lift picked for "${spellings[i]}" already has a goal in this file, as "${spellings[other]}". Pick another lift at Review, or exclude one of the rows.`,
      },
    ];
  });
}

/** Parses the dry run's or commit's `liftNames` field: a JSON object of file spelling to lift. */
export function parseLiftNames(field: string | undefined): Record<string, string> {
  return parseStringRecordField('liftNames', field, 'lift name to lift', MAX_IMPORT_ROWS);
}
