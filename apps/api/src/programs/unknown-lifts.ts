import { BadRequestException } from '@nestjs/common';
import { LIFT_CATALOG, NamedLift, complexIdOf, complexImportKey } from '@lifting-logbook/core';
import { ImportDelta, ImportError, ImportKind, ImportUnknownLift, IMPORT_ERROR_FIELD_LIFT } from '@lifting-logbook/types';
import { complexComponentLift } from '../lifts/barbell-complex.util';

/**
 * The import kinds whose lift names the account doesn't know Review maps by spelling (#1575). Lift
 * records and training maxes map theirs row by row (`liftOverrides`) and in the max list.
 */
export type LiftNameKind = Extract<ImportKind, 'program-spec' | 'complexes' | 'strength-goals'>;
export const LIFT_NAME_KINDS: ReadonlySet<ImportKind> = new Set<LiftNameKind>(['program-spec', 'complexes', 'strength-goals']);

const has = (map: Readonly<Record<string, string>>, name: string): boolean =>
  Object.prototype.hasOwnProperty.call(map, name);

const CATALOG_NAMES: ReadonlyMap<string, string> = new Map(LIFT_CATALOG.map((lift) => [lift.id, lift.name]));

/**
 * How a program-spec row stores a lift that its file named by an alias, or that Review mapped
 * (#1575), given what the import slot map resolves it to: a catalog lift by its display name,
 * which is what a plan shows for the row (an import stores some as their id), and anything else
 * as resolved, such as a custom lift's id or a preset's per-entry alias. Both routes go through
 * this, so a second import of a file whose spelling was remembered stores the same lift.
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
    (has(slotMap, name) ? complexComponentLift(slotMap[name] as string, customLifts) : undefined)
  );
}

/**
 * The program-spec rows with a lift named by one of the lifter's aliases stored as that lift
 * (`programSpecLift`). `written` is the slot map without aliases: a row naming a lift as written,
 * or a complex, is kept as it is, as before #1575, and so is a name nothing knows.
 */
export function withAliasedProgramLifts<R extends { lift: string }>(
  rows: R[],
  written: Readonly<Record<string, string>>,
  slotMap: Readonly<Record<string, string>>,
): R[] {
  return rows.map((r) => {
    const lift = r.lift.trim();
    if (complexIdOf(r.lift) !== undefined || has(written, lift) || !has(slotMap, lift)) return r;
    return { ...r, lift: programSpecLift(slotMap[lift] as string) };
  });
}

/**
 * Each row whose lift `liftNames` maps, as Review's choice for that spelling (#1575): what the
 * import slot map resolves the chosen lift to, stored as `store` gives. A choice the slot map
 * doesn't know, such as a custom lift deleted since Preview, is kept as chosen, so the commit's
 * row check reports it. A complex row of a program is never remapped.
 */
export function withLiftNames<R extends { lift: string }>(
  rows: R[],
  liftNames: Readonly<Record<string, string>>,
  slotMap: Readonly<Record<string, string>>,
  store: (resolved: string) => string = (resolved) => resolved,
): R[] {
  if (Object.keys(liftNames).length === 0) return rows;
  return rows.map((r) => {
    const spelling = r.lift.trim();
    if (!has(liftNames, spelling) || complexIdOf(spelling) !== undefined) return r;
    const lift = liftNames[spelling] as string;
    return { ...r, lift: has(slotMap, lift) ? store(slotMap[lift] as string) : lift };
  });
}

/**
 * Whether a program-spec or strength-goal row's lift resolves on the account. A program row naming
 * a complex counts: whether the account has it is the complex rows' own check (#1514).
 */
export function knowsLift(lift: string, slotMap: Readonly<Record<string, string>>): boolean {
  return complexIdOf(lift) !== undefined || has(slotMap, lift.trim());
}

/**
 * The lift names of `rows` that `known` rejects, each once in file order, with the preview deltas
 * whose rows use it (#1575). A complex's delta is keyed by its name; a program-spec or goal row's
 * is the delta at its position, which is why `rows` must be the rows the preview was built from.
 */
export function unknownLiftsOf<R extends { lift: string; complex?: string }>(
  rows: readonly R[],
  deltas: readonly ImportDelta[],
  known: (lift: string) => boolean,
): ImportUnknownLift[] {
  const keyAt = new Map(deltas.flatMap((d) => (d.rowIndex === undefined ? [] : [[d.rowIndex, d.key] as const])));
  const keys = new Map<string, Set<string>>();
  rows.forEach((r, i) => {
    const spelling = r.lift.trim();
    if (spelling === '' || known(r.lift)) return;
    const key = r.complex !== undefined ? complexImportKey(r.complex) : keyAt.get(i + 1);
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
 */
export function unknownLiftErrors(rows: readonly { lift: string }[], slotMap: Readonly<Record<string, string>>): ImportError[] {
  return rows.flatMap((r, i): ImportError[] =>
    r.lift.trim() === '' || knowsLift(r.lift, slotMap)
      ? []
      : [
          {
            row: i + 1,
            field: IMPORT_ERROR_FIELD_LIFT,
            code: 'UNRECOGNIZED_LIFT',
            message: `No lift is named "${r.lift.trim()}". Pick the lift it is at Review, or exclude the row.`,
          },
        ],
  );
}

/** Parses the dry run's or commit's `liftNames` field: a JSON object of file spelling to lift. */
export function parseLiftNames(field: string | undefined): Record<string, string> {
  if (field === undefined) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(field);
  } catch {
    throw new BadRequestException('Invalid JSON in form field: liftNames');
  }
  if (
    parsed === null ||
    typeof parsed !== 'object' ||
    Array.isArray(parsed) ||
    !Object.values(parsed).every((lift) => typeof lift === 'string')
  ) {
    throw new BadRequestException('`liftNames` must be a JSON object of lift name to lift');
  }
  return parsed as Record<string, string>;
}
