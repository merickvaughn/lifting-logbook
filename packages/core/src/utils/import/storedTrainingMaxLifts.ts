import { builtInLiftFor } from '../../catalog/builtInLift';
import { liftIdFor } from '../../catalog/liftIdentity';
import { TrainingMax } from '../../models';

/**
 * The incoming training maxes, each under the spelling the account already stores its lift's max
 * by, so an import replaces that max rather than writing a second one beside it (#3303).
 *
 * Training maxes are keyed by the exact `lift` string, and the column holds several spellings of
 * one catalog lift (docs/domain-model.md). An import resolves `Bench Press` to `bench-press` and
 * keeps `Back Squat` as written, so against a stored `Bench Press` and `Squat` it used to create
 * two new maxes that no program slot reads.
 *
 * A row whose exact spelling is stored keeps it. Otherwise a row naming a catalog lift takes the
 * stored spelling of the same lift; where two are stored, a name wins over the bare id and then
 * the first in sort order, as `storedIdListing` lists them. A custom lift or a name the app
 * doesn't know matches only its exact spelling.
 */
export function onStoredTrainingMaxLifts(
  incoming: readonly TrainingMax[],
  existing: readonly Pick<TrainingMax, 'lift'>[],
): TrainingMax[] {
  const stored = new Set(existing.map((m) => m.lift));
  const storedById = new Map<string, string>();
  for (const lift of [...stored].sort()) {
    if (builtInLiftFor(lift) === undefined) continue;
    const id = liftIdFor(lift);
    const prior = storedById.get(id);
    if (prior === undefined || (prior === id && lift !== id)) storedById.set(id, lift);
  }
  return incoming.map((m) => {
    if (stored.has(m.lift) || builtInLiftFor(m.lift) === undefined) return m;
    const lift = storedById.get(liftIdFor(m.lift));
    return lift === undefined ? m : { ...m, lift };
  });
}
