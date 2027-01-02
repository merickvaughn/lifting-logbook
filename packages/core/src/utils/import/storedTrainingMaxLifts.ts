import { builtInLiftFor } from '../../catalog/builtInLift';
import { liftIdFor } from '../../catalog/liftIdentity';
import { TrainingMax } from '../../models';

/**
 * The spelling an imported training max is written under, given the maxes the program stores:
 * the stored spelling of the same lift, so an import replaces that max rather than writing a
 * second one beside it (#3303).
 *
 * Training maxes are keyed by the exact `lift` string, and the column holds several spellings of
 * one catalog lift (docs/domain-model.md). An import resolves `Bench Press` to `bench-press` and
 * keeps `Back Squat` as written, so against a stored `Bench Press` and `Squat` it used to create
 * two new maxes that no program slot reads.
 *
 * A stored exact spelling keeps it. Otherwise a name for a catalog lift takes the stored spelling
 * of the same lift; where two are stored, a name wins over the bare id and then the first in sort
 * order, as `storedIdListing` lists them. A custom lift or a name the app doesn't know matches only
 * its exact spelling.
 */
export function storedTrainingMaxLift(existing: readonly Pick<TrainingMax, 'lift'>[]): (lift: string) => string {
  const stored = new Set(existing.map((m) => m.lift));
  const storedById = new Map<string, string>();
  for (const lift of [...stored].sort()) {
    if (builtInLiftFor(lift) === undefined) continue;
    const id = liftIdFor(lift);
    const prior = storedById.get(id);
    if (prior === undefined || (prior === id && lift !== id)) storedById.set(id, lift);
  }
  return (lift) => {
    if (stored.has(lift) || builtInLiftFor(lift) === undefined) return lift;
    return storedById.get(liftIdFor(lift)) ?? lift;
  };
}

/**
 * The incoming training maxes, each under {@link storedTrainingMaxLift}'s spelling: one row per
 * incoming row, in the same order, and the same object where the spelling is unchanged.
 * `buildTrainingMaxPreview` pairs rows by index and keys the file's spelling by the returned
 * object (#3518), so keep both guarantees.
 */
export function onStoredTrainingMaxLifts(
  incoming: readonly TrainingMax[],
  existing: readonly Pick<TrainingMax, 'lift'>[],
): TrainingMax[] {
  const storedLift = storedTrainingMaxLift(existing);
  return incoming.map((m) => {
    const lift = storedLift(m.lift);
    return lift === m.lift ? m : { ...m, lift };
  });
}
