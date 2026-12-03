import { suggestCatalogLifts } from '@lifting-logbook/core';
import type { ImportDelta, ImportKind } from '@lifting-logbook/types';

/**
 * The catalog lift Review pre-fills for each name in a preview the app doesn't know, keyed by the
 * file's own spelling (#1573). Lift records: an ambiguous row's original text. Training maxes: a
 * create or update row whose key isn't a lift the import resolves, since the server keeps those
 * as written. A name with no close catalog match is left out, and so stays blank at Review, and
 * so is one that names a known lift once case is ignored: Review already resolves those, or holds
 * them when the case fits two lifts (#911), and a suggestion would override that.
 * Each distinct name is matched once, however many rows share it.
 */
export function suggestedLiftNames(
  deltas: readonly ImportDelta[],
  destination: ImportKind | null,
  known: ReadonlySet<string>,
): Map<string, string> {
  const knownLower = new Set([...known].map((name) => name.toLowerCase()));
  const names = new Set<string>();
  for (const d of deltas) {
    if (destination === 'lift-records' && d.status === 'ambiguous' && d.originalLift) names.add(d.originalLift);
    if (destination === 'training-maxes' && (d.kind === 'create' || d.kind === 'update') && !known.has(d.key)) {
      names.add(d.key);
    }
  }
  const suggested = new Map<string, string>();
  for (const name of names) {
    if (knownLower.has(name.toLowerCase())) continue;
    const [best] = suggestCatalogLifts(name);
    if (best) suggested.set(name, best.lift.name);
  }
  return suggested;
}
