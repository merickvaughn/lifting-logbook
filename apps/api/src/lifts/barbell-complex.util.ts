import { COMPLEX_CATALOG, NamedLift, canonicalAliasFor, lookupLift } from '@lifting-logbook/core';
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

/** When the built-in complexes were added (#1818): the `createdAt` they report. */
const BUILT_IN_COMPLEXES_ADDED = new Date('2026-12-10T00:00:00.000Z');

/**
 * The account's complexes followed by the built-in ones (#1818), which every account has without
 * defining them. Every built-in is listed and found by its id, so a built-in program's
 * `complex:javorek-1` row always plans. By name, the account's own complex comes first: one made
 * before a built-in took its name keeps it and is what a name finds ({@link firstByName}). A
 * built-in has no owner, timing or max of its own. Use it wherever complexes are looked up or names
 * compared; edits and deletes go through the account's own list, so a built-in's id is a 404 there.
 */
export function withBuiltInComplexes(own: readonly BarbellComplex[]): BarbellComplex[] {
  return [
    ...own,
    ...COMPLEX_CATALOG.map((c) => ({
      id: c.id,
      userId: '',
      name: c.name,
      components: c.components,
      interval: null,
      trainingMax: null,
      createdAt: BUILT_IN_COMPLEXES_ADDED,
    })),
  ];
}

/**
 * Complexes by name, exact spelling and ignoring case, where an earlier complex outranks a later one
 * of the same name: the account's own before a built-in (#1818), as {@link withBuiltInComplexes}
 * lists them.
 */
export function firstByName(complexes: readonly BarbellComplex[]): {
  exact: Map<string, BarbellComplex>;
  lower: Map<string, BarbellComplex>;
} {
  const exact = new Map<string, BarbellComplex>();
  const lower = new Map<string, BarbellComplex>();
  for (const c of complexes) {
    if (!exact.has(c.name)) exact.set(c.name, c);
    if (!lower.has(c.name.toLowerCase())) lower.set(c.name.toLowerCase(), c);
  }
  return { exact, lower };
}
