import { BuiltInComplex, COMPLEX_CATALOG, NamedLift, canonicalAliasFor, lookupLift } from '@lifting-logbook/core';
import { BarbellComplex } from '@lifting-logbook/types';
import { modificationLiftId } from './lift-modification.util';

/**
 * How a complex component stores the lift called `name`, or `undefined` when it names no lift. A
 * catalog lift keeps the name it was given, which any spelling of its max resolves from
 * (`currentMaxLookup`). A custom lift is stored by its id, where its training max is kept (#1291),
 * and which a rename doesn't change.
 */
export function complexComponentLift(name: string, customLifts: readonly NamedLift[]): string | undefined {
  if (modificationLiftId(name, customLifts) === undefined) return undefined;
  return lookupLift(name, customLifts).custom?.id ?? name;
}

/** The name a stored lift shows when its custom lift has been deleted. */
const DELETED_LIFT_NAME = 'Deleted lift';

/**
 * The name to show for a lift as a complex component or saved group stores it: a custom lift's
 * current name for its id, a catalog lift as stored, or {@link DELETED_LIFT_NAME} when it is
 * neither, because its custom lift was deleted. The API's responses and the import previews show
 * stored lifts through this one function (#1742).
 */
export function storedLiftName(lift: string, customLifts: readonly NamedLift[]): string {
  const { builtIn, custom } = lookupLift(lift, customLifts);
  return custom?.name ?? (builtIn ? lift : DELETED_LIFT_NAME);
}

/**
 * Whether one of `named`, `exceptId` aside, has the name `name`, ignoring case (#1532): how a
 * complex or saved group finds its name taken by another complex or saved group (#1742), since
 * Settings → Groups lists them together and two of one name would read as one.
 */
export function isNameTaken(name: string, named: readonly { id: string; name: string }[], exceptId?: string): boolean {
  const lower = name.toLowerCase();
  return named.some((n) => n.id !== exceptId && n.name.toLowerCase() === lower);
}

/**
 * Whether `name` is a lift's name, which a complex can't take: the timer and a lift's settings find
 * a lift by the name a plan shows, so a complex called `Squat` would read as the lift. Case is
 * ignored (#1506), as it is for a custom lift's name, so `squat` counts too.
 */
export function isLiftName(name: string, customLifts: readonly NamedLift[]): boolean {
  const lower = name.toLowerCase();
  return (
    modificationLiftId(name, customLifts) !== undefined ||
    canonicalAliasFor(name) !== undefined ||
    customLifts.some((lift) => lift.name.toLowerCase() === lower)
  );
}

/**
 * A built-in complex in a list of complexes (#1818): its catalog entry, marked as built in (#2095).
 * It has no owner, timing, max or creation time, rather than placeholder ones a reader could take
 * for real values.
 */
export type ListedBuiltInComplex = BuiltInComplex & { builtIn: true };

/** One of the account's complexes, or a built-in one. */
export type ListedComplex = BarbellComplex | ListedBuiltInComplex;

/** Whether `complex` is a built-in one. */
export function isBuiltIn(complex: ListedComplex): complex is ListedBuiltInComplex {
  return 'builtIn' in complex;
}

/**
 * The account's complexes followed by the built-in ones (#1818), which every account has without
 * defining them. Every built-in is listed and found by its id, so a built-in program's
 * `complex:javorek-1` row always plans. By name, the account's own complex comes first: one made
 * before a built-in took its name keeps it and is what a name finds ({@link firstByName}). Use it
 * wherever complexes are looked up or names compared; edits and deletes go through the account's
 * own list, so a built-in's id is a 404 there.
 */
export function withBuiltInComplexes(own: readonly BarbellComplex[]): ListedComplex[] {
  return [...own, ...COMPLEX_CATALOG.map((c): ListedBuiltInComplex => ({ ...c, builtIn: true }))];
}

/**
 * Complexes by name, exact spelling and ignoring case, where an earlier complex outranks a later one
 * of the same name: the account's own before a built-in (#1818), as {@link withBuiltInComplexes}
 * lists them.
 */
export function firstByName<T extends { name: string }>(complexes: readonly T[]): {
  exact: Map<string, T>;
  lower: Map<string, T>;
} {
  const exact = new Map<string, T>();
  const lower = new Map<string, T>();
  for (const c of complexes) {
    if (!exact.has(c.name)) exact.set(c.name, c);
    if (!lower.has(c.name.toLowerCase())) lower.set(c.name.toLowerCase(), c);
  }
  return { exact, lower };
}
