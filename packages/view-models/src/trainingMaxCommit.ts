import type { ImportDelta } from '@lifting-logbook/types';

/**
 * A training max on the Review list. `date` is the file's Date Updated for the row,
 * `YYYY-MM-DD`; it is absent once the weight is edited, or from an API that doesn't send it,
 * and the row is then dated today.
 */
export type EditableMax = { lift: string; label: string; weight: string; date?: string | undefined };

// ImportDelta.key can repeat a natural key with a `#N` suffix, which identifies a row
// only in the wizard.
export function naturalKeyOf(delta: ImportDelta): string {
  return delta.key.replace(/#\d+$/, '');
}

type Row = { lift: string; weight: number; date: string };

/**
 * The rows of the training-max file the wizard commits: the Review list as edited, plus the file's rows
 * Review doesn't list, so the server counts each of them as skipped the way the preview did
 * (#1123, #1128). Each row keeps the file's date unless its weight was edited.
 *
 * A row Review doesn't list is the newest row of a lift the file leaves unchanged, or an older
 * row of a lift. An older row goes in only behind its lift's newest row, and takes that row's
 * date: the server keeps the most recent row of a lift and, between rows of one day, the first,
 * so the older row is always the skip. Without the newest row (removed, or its weight cleared)
 * the older row would be written instead, so it stays out too.
 */
export function trainingMaxCommitRows(
  reviewMaxes: readonly EditableMax[],
  deltas: readonly ImportDelta[],
  excludedKeys: ReadonlySet<string>,
  today: string,
): Row[] {
  // A cleared or zero weight isn't sent.
  const row = (lift: string, weight: string | undefined, date: string): Row[] =>
    Number(weight) > 0 ? [{ lift, weight: Number(weight), date }] : [];
  const newest: Row[] = [];
  const listed = new Set(reviewMaxes.map((r) => r.lift));
  for (const r of reviewMaxes) {
    if (!excludedKeys.has(r.lift)) newest.push(...row(r.lift, r.weight, r.date ?? today));
  }
  // A lift's first delta is its newest row, and the only one with a bare key.
  for (const d of deltas) {
    if (d.kind === 'skip' && d.key === naturalKeyOf(d) && !listed.has(d.key) && !excludedKeys.has(d.key)) {
      newest.push(...row(d.key, d.after, d.date ?? today));
    }
  }
  const dateOf = new Map(newest.map((r) => [r.lift, r.date]));
  const older: Row[] = [];
  for (const d of deltas) {
    const date = dateOf.get(naturalKeyOf(d));
    if (d.key !== naturalKeyOf(d) && date !== undefined && !excludedKeys.has(d.key)) {
      older.push(...row(naturalKeyOf(d), d.after, date));
    }
  }
  return [...newest, ...older];
}

/**
 * The rows of a training-max file that match a stored max exactly, which Review doesn't list and
 * the import won't write (#3518): each lift's newest row, skipped, that Review has no row for.
 */
export function unchangedMaxDeltas(
  reviewMaxes: readonly EditableMax[],
  deltas: readonly ImportDelta[],
  excludedKeys: ReadonlySet<string>,
): ImportDelta[] {
  const reviewed = new Set(reviewMaxes.map((row) => row.lift));
  // A lift's first delta is its newest row, and the only one with a bare key.
  return deltas.filter(
    (d) =>
      d.kind === 'skip' &&
      d.before !== undefined &&
      d.key === naturalKeyOf(d) &&
      !reviewed.has(d.key) &&
      !excludedKeys.has(d.key),
  );
}

/** A lift as Preview names it: the stored name, and the file's spelling when it differs (#3518). */
function maxName(label: string, fileLift: string | undefined): string {
  return fileLift === undefined ? label : `${label} (${fileLift} in your file)`;
}

/**
 * What Review says about the file's maxes it doesn't list because they're stored unchanged
 * (#3518), or null when there are none. Without it a file of 3 rows showed 2 and the third read
 * as lost.
 */
export function unchangedMaxesNote(
  reviewMaxes: readonly EditableMax[],
  deltas: readonly ImportDelta[],
  excludedKeys: ReadonlySet<string>,
): string | null {
  const unchanged = unchangedMaxDeltas(reviewMaxes, deltas, excludedKeys);
  if (unchanged.length === 0) return null;
  const names = unchanged.map((d) => `${maxName(d.label, d.fileLift)} ${Number(d.after)} lbs`).join(', ');
  return unchanged.length === 1
    ? `1 max in this file is already stored with the same weight, so it isn’t listed here and won’t be written: ${names}.`
    : `${unchanged.length} maxes in this file are already stored with the same weight, so they aren’t listed here and won’t be written: ${names}.`;
}

/**
 * Each training max the import writes, as the Preview step lists it (#3303): the lift's stored
 * name, which the server writes a file's other spelling of a catalog lift under, with that
 * spelling beside it (#3518), the weight, and the stored weight it replaces. A row Review mapped
 * to another lift names that lift as the lifter typed it, since that lift's stored max isn't
 * known here. A stored max the file repeats unchanged comes last, as the same as stored and
 * skipped.
 */
export function trainingMaxPreviewLines(
  reviewMaxes: readonly EditableMax[],
  deltas: readonly ImportDelta[],
  excludedKeys: ReadonlySet<string>,
  mapped: { mappedMaxLifts: ReadonlyMap<string, string>; maxLiftText: ReadonlyMap<string, string> },
): string[] {
  const storedWeight = new Map(deltas.flatMap((d) => (d.before === undefined ? [] : [[d.key, d.before] as const])));
  const fileLift = new Map(deltas.flatMap((d) => (d.fileLift === undefined ? [] : [[d.key, d.fileLift] as const])));
  // A stored max the file repeats unchanged, so the skip count has a name.
  const unchanged = unchangedMaxDeltas(reviewMaxes, deltas, excludedKeys).map(
    (d) => `${maxName(d.label, d.fileLift)}: ${Number(d.after)} lbs, the same as stored, so skipped`,
  );
  const written = reviewMaxes
    .filter((row) => !excludedKeys.has(row.lift) && Number(row.weight) > 0)
    .map((row) => {
      const weight = `${Number(row.weight)} lbs`;
      if (mapped.mappedMaxLifts.has(row.lift)) {
        return `${row.label} as ${mapped.maxLiftText.get(row.lift)?.trim() ?? ''}: ${weight}`;
      }
      const name = maxName(row.label, fileLift.get(row.lift));
      const before = storedWeight.get(row.lift);
      if (before === undefined) return `${name}: ${weight}, a new max`;
      if (Number(before) === Number(row.weight)) return `${name}: ${weight}, the same as stored, so skipped`;
      return `${name}: ${weight}, replacing ${Number(before)} lbs`;
    });
  return [...written, ...unchanged];
}

/**
 * The training-max file the wizard commits, from {@link trainingMaxCommitRows}. `mappedLifts`
 * renames a lift the file spells in a way the app doesn't know to the lift Review mapped it to,
 * along with its older rows (#1512).
 */
export function buildTrainingMaxesCsv(
  reviewMaxes: readonly EditableMax[],
  deltas: readonly ImportDelta[],
  excludedKeys: ReadonlySet<string>,
  today: string,
  mappedLifts: ReadonlyMap<string, string> = new Map(),
): string {
  const lines = trainingMaxCommitRows(reviewMaxes, deltas, excludedKeys, today).map((r) => {
    const lift = mappedLifts.get(r.lift) ?? r.lift;
    return `${r.date},"${lift.replace(/"/g, '""')}",${r.weight}`;
  });
  return ['Date Updated,Lift,Weight', ...lines].join('\n');
}
