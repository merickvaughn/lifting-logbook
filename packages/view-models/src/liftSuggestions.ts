import { ALL_SLOT_MAP_ALIASES, LIFT_CATALOG, builtInLiftFor, liftIdFor, liftSpellings, suggestCatalogLifts } from '@lifting-logbook/core';
import type { ImportDelta, ImportKind, ImportUnknownLift } from '@lifting-logbook/types';

/**
 * One lift a Review lift box offers: the name it fills in, and every spelling that finds it,
 * lower-cased once here so a keystroke's search allocates nothing (the name is among them).
 */
export interface LiftBoxChoice {
  name: string;
  spellings: readonly string[];
}

function choice(name: string, spellings: readonly string[]): LiftBoxChoice {
  return { name, spellings: [...new Set([name, ...spellings].map((s) => s.toLowerCase()))] };
}

/**
 * What a Review lift box offers, one entry per lift (#3304): each catalog lift by its catalog name,
 * a slot-map name no catalog lift has, and the lifter's custom lifts. A catalog lift's aliases
 * ("CBL Curls", "cable-curl") find it but aren't offered beside it, so typing "Curl" no longer
 * lists one lift under four spellings. Web and phone both offer this list.
 */
export function liftBoxChoices(customLifts: readonly { name: string }[]): LiftBoxChoice[] {
  const choices = new Map<string, LiftBoxChoice>();
  for (const lift of LIFT_CATALOG) choices.set(lift.name, choice(lift.name, liftSpellings(lift.name)));
  for (const alias of ALL_SLOT_MAP_ALIASES) {
    if (!builtInLiftFor(alias) && !choices.has(alias)) choices.set(alias, choice(alias, []));
  }
  for (const { name } of customLifts) {
    if (!choices.has(name)) choices.set(name, choice(name, []));
  }
  return [...choices.values()];
}

/**
 * The lift names a box offers for what's typed (#3304), each lift once: those whose name or any
 * spelling contains it, ignoring case. None once the box is empty or already holds a spelling
 * exactly.
 */
export function liftBoxMatches(value: string, choices: readonly LiftBoxChoice[], limit: number): string[] {
  const typed = value.trim().toLowerCase();
  if (typed === '') return [];
  const hits: string[] = [];
  for (const { name, spellings } of choices) {
    if (spellings.includes(typed)) return [];
    if (spellings.some((s) => s.includes(typed))) hits.push(name);
  }
  return hits.slice(0, limit);
}

/**
 * The catalog lift Review pre-fills for each name in a preview the app doesn't know, keyed by the
 * file's own spelling (#1573). Lift records: an ambiguous row's original text. Training maxes: a
 * create or update row whose key isn't a lift the import resolves, since the server keeps those
 * as written. A program-spec, complexes or strength-goal file: each of its `unknownLifts` (#1575).
 * A name with no close catalog match is left out, and so stays blank at Review, and
 * so is one that names a known lift once case is ignored: Review already resolves those, or holds
 * them when the case fits two lifts (#911), and a suggestion would override that.
 * Each distinct name is matched once, however many rows share it.
 *
 * A training max keeps one row per lift, so Review holds a row mapped onto a lift another row of
 * the commit already sets (#1512). A suggestion that would land there, or that two names share, is
 * left out: pre-filling it would block a file that commits as it stands.
 */
export function suggestedLiftNames(
  deltas: readonly ImportDelta[],
  destination: ImportKind | null,
  known: ReadonlySet<string>,
  unknownLifts: readonly Pick<ImportUnknownLift, 'spelling'>[] = [],
): Map<string, string> {
  const knownLower = new Set([...known].map((name) => name.toLowerCase()));
  const names = new Set<string>(unknownLifts.map(({ spelling }) => spelling));
  for (const d of deltas) {
    if (destination === 'lift-records' && d.status === 'ambiguous' && d.originalLift) names.add(d.originalLift);
    if (destination === 'training-maxes' && (d.kind === 'create' || d.kind === 'update') && !known.has(d.key)) {
      names.add(d.key);
    }
  }
  const suggested = new Map<string, string>();
  const namesPerLift = new Map<string, number>();
  for (const name of names) {
    if (knownLower.has(name.toLowerCase())) continue;
    const [best] = suggestCatalogLifts(name);
    if (!best) continue;
    suggested.set(name, best.lift.name);
    namesPerLift.set(best.lift.id, (namesPerLift.get(best.lift.id) ?? 0) + 1);
  }
  if (destination === 'training-maxes') {
    const inFile = new Set(deltas.map((d) => liftIdFor(d.key)));
    for (const [name, lift] of suggested) {
      const id = liftIdFor(lift);
      if (inFile.has(id) || (namesPerLift.get(id) ?? 0) > 1) suggested.delete(name);
    }
  }
  return suggested;
}
