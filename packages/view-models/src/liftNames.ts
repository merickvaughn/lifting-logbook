import { builtInLiftFor, liftSpellings, storedIdListing } from '@lifting-logbook/core';

// How a page names a stored lift (#1290, #1780). Moved from apps/web so the mobile app names lifts
// as web does (#3054).

/** `archived`: a deleted lift (#1137), named where its sets are shown but never offered to pick (#1293). */
export type CustomLiftName = { id: string; name: string; archived?: true };

/** A custom lift as a page names it: its id and name, and whether it was deleted (#1293). */
export function toCustomLiftName(lift: { id: string; name: string; archivedAt?: string | null }): CustomLiftName {
  return { id: lift.id, name: lift.name, ...(lift.archivedAt && { archived: true as const }) };
}

/**
 * What to list and show each stored `lift` as: a custom lift's name for its id, which import
 * stores its sets under (#1290, #1503), otherwise `storedIdListing`'s name.
 */
export function liftListing(names: Iterable<string>, customLifts: readonly CustomLiftName[]): (name: string) => string {
  const custom = new Map(customLifts.map((lift) => [lift.id, lift.name]));
  const listing = storedIdListing(names);
  return (name) => custom.get(name) ?? listing(name);
}

export const NO_CUSTOM_LIFTS: readonly CustomLiftName[] = [];

/**
 * What a workout's pages show each stored `lift` as, listed against its planned lifts (#1780), so
 * every list on one page names a lift the same way.
 */
export function plannedLiftName(
  planned: readonly { lift: string }[],
  customLifts: readonly CustomLiftName[] = NO_CUSTOM_LIFTS,
): (name: string) => string {
  return liftListing(
    planned.map((d) => d.lift),
    customLifts,
  );
}

// How a lift picker matches what the lifter typed. Moved from apps/web so the mobile pickers match
// lifts as web does (#3168).

/**
 * Whether a lift picker's option `name` matches what the lifter typed: any spelling of the lift
 * (its name, catalog id or an alias) containing `query`, ignoring case, so "barbell thruster"
 * finds Thruster (#2117). An empty query matches every lift.
 */
export function liftMatchesQuery(name: string, query: string): boolean {
  const q = query.trim().toLowerCase();
  return liftSpellings(name).some((spelling) => spelling.toLowerCase().includes(q));
}

/**
 * The spelling that made `name` match `query` when its name alone doesn't contain the query, so
 * a picker can show why it was offered: "RDL" for Romanian Deadlift (#2164). Prefers a written
 * spelling to the catalog id ("Barbell Thruster", not "thruster"); an id is shown with spaces for
 * hyphens. `undefined` when the name itself matches, or the query is empty.
 */
export function matchedSpelling(name: string, query: string): string | undefined {
  const q = query.trim().toLowerCase();
  if (q === '' || name.toLowerCase().includes(q)) return undefined;
  const hits = liftSpellings(name).filter((spelling) => spelling.toLowerCase().includes(q));
  const written = hits.find((spelling) => !/^[a-z0-9-]+$/.test(spelling));
  return written ?? hits[0]?.replace(/-/g, ' ');
}

/**
 * Whether a typed lift name already names a lift: one of a picker's `options` (the catalog's names
 * and the lifter's custom lifts), ignoring case, or any exact spelling of a catalog lift ("RDL").
 * A name that doesn't is saved under the name as typed, as a lift of its own (#2199).
 */
export function isKnownLift(name: string, options: readonly string[]): boolean {
  const typed = name.trim();
  const lower = typed.toLowerCase();
  return builtInLiftFor(typed) !== undefined || options.some((option) => option.toLowerCase() === lower);
}

/**
 * The option a typed name is most likely a slip for (#2199): one whose name or other spelling is
 * the typed name in another case, or one edit away from it (a letter added, dropped, changed, or
 * two swapped), so "Bench Pres" offers Bench Press and "rdl" Romanian Deadlift. A catalog id counts
 * with spaces for hyphens. `undefined` when nothing is that close; the first alphabetically wins a tie.
 */
export function nearMissLift(name: string, options: readonly string[]): string | undefined {
  const typed = name.trim().toLowerCase();
  if (typed === '') return undefined;
  const sorted = [...options].sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' }));
  const spellings = (option: string) => liftSpellings(option).map((s) => s.toLowerCase().replace(/-/g, ' '));
  return (
    sorted.find((option) => spellings(option).includes(typed)) ??
    // One edit is most of a short abbreviation, so "DL" isn't offered RDL; they still match in another case.
    sorted.find((option) => spellings(option).some((spelling) => spelling.length > 3 && oneEditApart(typed, spelling)))
  );
}

/** Whether `a` becomes `b` by one insertion, deletion, substitution or swap of adjacent letters. */
function oneEditApart(a: string, b: string): boolean {
  if (a === b || Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i += 1;
  if (a.length === b.length) {
    const rest = (from: number) => a.slice(from) === b.slice(from);
    return rest(i + 1) || (a[i] === b[i + 1] && a[i + 1] === b[i] && rest(i + 2));
  }
  return a.length > b.length ? a.slice(i + 1) === b.slice(i) : a.slice(i) === b.slice(i + 1);
}
