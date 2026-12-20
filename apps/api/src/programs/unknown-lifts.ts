import { LIFT_CATALOG, NamedLift, buildImportSlotMap, complexIdOf, liftIdFor } from '@lifting-logbook/core';
import type { ImportDelta, ImportError, ImportKind, ImportUnknownLift } from '@lifting-logbook/types';
import { IMPORT_ERROR_FIELD_LIFT } from '@lifting-logbook/types/values';
import { complexComponentLift } from '../lifts/barbell-complex.util';
import { RepositoryBundle } from '../ports/factory';
import { MAX_IMPORT_ROWS, parseStringRecordField } from './import-file.util';

/**
 * The import kinds whose lift names the account doesn't know Review maps by spelling (#1575). Lift
 * records and training maxes map theirs row by row (`liftOverrides`) and in the max list.
 */
export type LiftNameKind = Extract<ImportKind, 'program-spec' | 'complexes' | 'groups' | 'strength-goals'>;
const LIFT_NAME_KINDS: ReadonlySet<ImportKind> = new Set<LiftNameKind>(['program-spec', 'complexes', 'groups', 'strength-goals']);
export const isLiftNameKind = (kind: ImportKind): kind is LiftNameKind => LIFT_NAME_KINDS.has(kind);

const has = (map: Readonly<Record<string, string>>, name: string): boolean =>
  Object.prototype.hasOwnProperty.call(map, name);

/** A row's lift as the file writes it. A file with no `Lift` column parses it as `undefined`. */
export const liftOf = (row: { lift?: unknown }): string => String(row.lift ?? '').trim();

const CATALOG_NAMES: ReadonlyMap<string, string> = new Map(LIFT_CATALOG.map((lift) => [lift.id, lift.name]));

/** A program-spec row's slot: its natural key without the lift. */
interface SpecSlot {
  week: number;
  offset: number;
  order: number;
}

/**
 * What a lift name resolves against (#1575): the import slot map, which includes the lifter's custom
 * lifts and aliases, the custom lifts, and what the destination already stores.
 */
export interface LiftNameContext {
  slotMap: Readonly<Record<string, string>>;
  /** The slot map without the lifter's aliases: the names a file's row can use as written. */
  written: Readonly<Record<string, string>>;
  customLifts: readonly NamedLift[];
  /**
   * The lifts the program's spec or goals store. A row naming one is kept as written: the spec's
   * natural key includes the lift and goals are kept one per lift, so resolving a spelling stored
   * before #1575 would add a second row beside it rather than update it. Empty for complexes.
   */
  stored: ReadonlySet<string>;
  /** Program spec only: its stored rows by lift (`liftIdFor`), for `programRowLift`. */
  storedSlots?: ReadonlyMap<string, readonly (SpecSlot & { lift: string })[]>;
}

/** Reads what a `kind` file's lift names resolve against, for the program `program`. */
export async function liftNameContext(kind: LiftNameKind, repos: RepositoryBundle, program: string): Promise<LiftNameContext> {
  const [customLifts, aliases, spec, goals] = await Promise.all([
    repos.customLift.list(),
    repos.liftAlias.list(),
    kind === 'program-spec' ? repos.liftingProgramSpec.getProgramSpec(program) : Promise.resolve([]),
    kind === 'strength-goals' ? repos.strengthGoal.getGoals(program) : Promise.resolve([]),
  ]);
  const storedSlots = new Map<string, (SpecSlot & { lift: string })[]>();
  for (const row of spec) {
    const id = liftIdFor(row.lift);
    storedSlots.set(id, [...(storedSlots.get(id) ?? []), row]);
  }
  return {
    slotMap: buildImportSlotMap(customLifts, aliases),
    written: buildImportSlotMap(customLifts),
    customLifts,
    stored: new Set([...spec, ...goals].map(liftOf)),
    ...(kind === 'program-spec' ? { storedSlots } : {}),
  };
}

/**
 * How a program row or complex component stores a lift that its file named by an alias, or that
 * Review mapped (#1575), given what the import slot map resolves it to: a catalog lift by its
 * display name, which is what a plan, the complexes editor and a file naming the lift use (import
 * resolves some names to the catalog id), and anything else as resolved, such as a custom lift's id
 * or a preset's per-entry alias. Both routes go through this, so a second import of a file whose
 * spelling was remembered stores the same lift.
 */
function programSpecLift(resolved: string): string {
  return CATALOG_NAMES.get(resolved) ?? resolved;
}

/**
 * How a program row stores a lift that its file named by an alias, or that Review mapped: as the
 * spec already spells that lift, preferring the row in the same slot, so a re-import updates the
 * stored row rather than adding one beside it, and otherwise through `programSpecLift`.
 */
function programRowLift(row: Partial<SpecSlot>, resolved: string, context: LiftNameContext): string {
  const lift = programSpecLift(resolved);
  const slots = context.storedSlots?.get(liftIdFor(lift)) ?? [];
  const same = slots.find((s) => s.week === row.week && s.offset === row.offset && s.order === row.order);
  return (same ?? slots[0])?.lift ?? lift;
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
 * does a lift the program's spec or goals already store.
 */
function knowsLift(kind: LiftNameKind, lift: string, context: LiftNameContext): boolean {
  const name = lift.trim();
  switch (kind) {
    // A saved group's lift (#1742) is stored as a complex component's is.
    case 'complexes':
    case 'groups':
      return complexComponentLiftFor(name, context.customLifts, context.slotMap) !== undefined;
    case 'program-spec':
      return complexIdOf(name) !== undefined || has(context.slotMap, name) || context.stored.has(name);
    case 'strength-goals':
      return has(context.slotMap, name) || context.stored.has(name);
  }
}

/**
 * The program-spec rows with a lift named by one of the lifter's aliases stored as that lift
 * (`programRowLift`). A row naming a lift as written, a complex, or a lift the spec stores is kept
 * as it is, as before #1575, and so is a name nothing knows.
 */
export function withAliasedProgramLifts<R extends { lift: string } & SpecSlot>(rows: R[], context: LiftNameContext): R[] {
  return rows.map((r) => {
    const lift = liftOf(r);
    if (complexIdOf(lift) !== undefined || has(context.written, lift) || context.stored.has(lift) || !has(context.slotMap, lift)) {
      return r;
    }
    return { ...r, lift: programRowLift(r, context.slotMap[lift] as string, context) };
  });
}

/**
 * Each row whose lift the account doesn't know and `liftNames` maps, as Review's choice for that
 * spelling (#1575): what the import slot map resolves the chosen lift to, stored as a goal stores it,
 * as a program row stores it (`programRowLift`), or for a complex component through
 * `programSpecLift`. A row naming a lift the account knows is left as it is. `mapped[i]` says whether
 * it changed `rows[i]`.
 *
 * A choice that names no lift, such as a custom lift deleted since Preview, is an error on each row
 * that uses its spelling, so the wizard refreshes its custom lifts and Review asks again.
 */
export function withLiftNames<R extends { lift: unknown }>(
  rows: R[],
  liftNames: Readonly<Record<string, string>>,
  kind: LiftNameKind,
  context: LiftNameContext,
): { rows: R[]; mapped: boolean[]; errors: ImportError[] } {
  const errors: ImportError[] = [];
  const mapped = rows.map(() => false);
  const store = (r: R, resolved: string): string =>
    kind === 'strength-goals'
      ? resolved
      : kind === 'program-spec'
        ? programRowLift(r as Partial<SpecSlot>, resolved, context)
        : programSpecLift(resolved);
  const mappedRows = rows.map((r, i) => {
    const spelling = liftOf(r);
    if (spelling === '' || !has(liftNames, spelling) || knowsLift(kind, spelling, context)) return r;
    const lift = liftNames[spelling] as string;
    if (!has(context.slotMap, lift)) {
      errors.push({
        row: i + 1,
        field: IMPORT_ERROR_FIELD_LIFT,
        code: 'unrecognized-lift',
        message: `The lift picked for "${spelling}" isn't on this account any more. Pick it again at Review.`,
      });
      return r;
    }
    mapped[i] = true;
    return { ...r, lift: store(r, context.slotMap[lift] as string) };
  });
  return { rows: mappedRows, mapped, errors };
}

/**
 * The lift names of a program spec's or goal file's rows that the account doesn't know, each once in
 * file order, with the preview deltas whose rows use it (#1575). A row's delta is the one at its
 * position, which is why `rows` must be the rows the preview was built from.
 */
export function unknownLiftsOf(
  kind: Exclude<LiftNameKind, 'complexes' | 'groups'>,
  rows: readonly { lift: string }[],
  deltas: readonly ImportDelta[],
  context: LiftNameContext,
): ImportUnknownLift[] {
  const keyAt = new Map(deltas.flatMap((d) => (d.rowIndex === undefined ? [] : [[d.rowIndex, d.key] as const])));
  const keys = new Map<string, Set<string>>();
  rows.forEach((r, i) => {
    const spelling = liftOf(r);
    if (spelling === '' || knowsLift(kind, spelling, context)) return;
    const spelled = keys.get(spelling) ?? new Set<string>();
    // Both previews give every row a delta at its position, so `key` is only undefined to the type.
    const key = keyAt.get(i + 1);
    if (key !== undefined) spelled.add(key);
    keys.set(spelling, spelled);
  });
  return [...keys].map(([spelling, spelled]) => ({ spelling, keys: [...spelled] }));
}

/**
 * The commit's row check for a program-spec or strength-goal file (#1575): each row naming a lift
 * the account doesn't know, which Review maps or excludes. Before #1575 such a row was stored as
 * written, under a name no training max or history reaches. `row` is the row's position in `rows`.
 * A row with no lift is the validator's `lift-empty`.
 */
export function unknownLiftErrors(
  kind: Exclude<LiftNameKind, 'complexes' | 'groups'>,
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
            code: 'unrecognized-lift',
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
 * `spellings[i]` is how the file wrote `goals[i]`'s lift and `mapped[i]` whether Review mapped it;
 * `row` is the position in `goals`.
 */
export function mappedGoalClashes(
  goals: readonly { lift: string }[],
  spellings: readonly string[],
  mapped: readonly boolean[],
): ImportError[] {
  return goals.flatMap((goal, i): ImportError[] => {
    if (!mapped[i]) return [];
    const id = liftIdFor(goal.lift);
    const other = goals.findIndex((g, j) => j !== i && spellings[j] !== spellings[i] && liftIdFor(g.lift) === id);
    if (other < 0) return [];
    return [
      {
        row: i + 1,
        field: IMPORT_ERROR_FIELD_LIFT,
        code: 'goal-lift-duplicate',
        message: `The lift picked for "${spellings[i]}" already has a goal in this file, as "${spellings[other]}". Pick another lift at Review, or exclude one of the rows.`,
      },
    ];
  });
}

/** Parses the dry run's or commit's `liftNames` field: a JSON object of file spelling to lift. */
export function parseLiftNames(field: string | undefined): Record<string, string> {
  return parseStringRecordField('liftNames', field, 'lift name to lift', MAX_IMPORT_ROWS);
}
