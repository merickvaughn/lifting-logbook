import { liftIdFor, suggestCatalogLifts } from '@lifting-logbook/core';
import type { ImportDelta, ImportKind, ImportUnknownLift } from '@lifting-logbook/types';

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
