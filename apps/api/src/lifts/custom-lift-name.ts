import { LIFT_CATALOG, builtInLiftFor, canonicalAliasFor, complexIdOf } from '@lifting-logbook/core';

/**
 * The names no custom lift can take, which both the custom-lift API and the custom-lift import
 * (#1531) refuse, so the two can't drift apart. `name` is trimmed by both callers.
 */

/** Every catalog lift's name, id and alias, lower-cased, to its display name (#1555). */
const CATALOG_NAMES_LOWER: ReadonlyMap<string, string> = new Map(
  LIFT_CATALOG.flatMap((lift) =>
    [lift.name, lift.id, ...(lift.aliases ?? [])].map((name) => [name.toLowerCase(), lift.name] as const),
  ),
);

/**
 * The display name of the built-in lift `name` spells in any case, such as `Front Squat` for
 * `front squat` or `Back Squat` for `squat`, so a refusal can say which lift to use instead.
 */
export function builtInNameFor(name: string): string | undefined {
  const alias = canonicalAliasFor(name);
  return CATALOG_NAMES_LOWER.get(name.toLowerCase()) ?? (alias === undefined ? undefined : builtInLiftFor(alias)?.name);
}

/**
 * A built-in lift's name in any case (#911): a slot-map name, or since #1555 any catalog lift's name,
 * id or alias, so a well-known lift is used from the catalog rather than copied into a custom lift.
 * Or a `complex:` row's (#1495), which would plan as a complex. A custom lift named before #1555 by
 * a catalog name is kept; the API lets it keep that name (ADR-036 Amendment 5).
 */
export function isReservedLiftName(name: string): boolean {
  return (
    canonicalAliasFor(name) !== undefined ||
    CATALOG_NAMES_LOWER.has(name.toLowerCase()) ||
    complexIdOf(name) !== undefined
  );
}

/**
 * One of the account's complexes' names, ignoring case (#1506): the timer and a lift's settings find
 * a lift by the name a plan shows, so the two would read as one.
 */
export function isComplexName(name: string, complexes: readonly { name: string }[]): boolean {
  const lower = name.toLowerCase();
  return complexes.some((c) => c.name.toLowerCase() === lower);
}
