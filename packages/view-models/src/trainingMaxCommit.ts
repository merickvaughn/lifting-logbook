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
 * Each training max the import writes, as the Preview step lists it (#3303): the lift's stored
 * name, which the server writes a file's other spelling of a catalog lift under, the weight, and
 * the stored weight it replaces. A row Review mapped to another lift names that lift as the
 * lifter typed it, since that lift's stored max isn't known here. A stored max the file repeats
 * unchanged comes last, as the same as stored and skipped.
 */
export function trainingMaxPreviewLines(
  reviewMaxes: readonly EditableMax[],
  deltas: readonly ImportDelta[],
  excludedKeys: ReadonlySet<string>,
  mapped: { mappedMaxLifts: ReadonlyMap<string, string>; maxLiftText: ReadonlyMap<string, string> },
): string[] {
  const storedWeight = new Map(deltas.flatMap((d) => (d.before === undefined ? [] : [[d.key, d.before] as const])));
  const reviewed = new Set(reviewMaxes.map((row) => row.lift));
  // A stored max the file repeats unchanged, so the skip count has a name. A lift's first delta
  // is its newest row, and the only one with a bare key.
  const unchanged = deltas
    .filter(
      (d) =>
        d.kind === 'skip' &&
        d.before !== undefined &&
        d.key === naturalKeyOf(d) &&
        !reviewed.has(d.key) &&
        !excludedKeys.has(d.key),
    )
    .map((d) => `${d.label}: ${Number(d.after)} lbs, the same as stored, so skipped`);
  const written = reviewMaxes
    .filter((row) => !excludedKeys.has(row.lift) && Number(row.weight) > 0)
    .map((row) => {
      const weight = `${Number(row.weight)} lbs`;
      if (mapped.mappedMaxLifts.has(row.lift)) {
        return `${row.label} as ${mapped.maxLiftText.get(row.lift)?.trim() ?? ''}: ${weight}`;
      }
      const before = storedWeight.get(row.lift);
      if (before === undefined) return `${row.label}: ${weight}, a new max`;
      if (Number(before) === Number(row.weight)) return `${row.label}: ${weight}, the same as stored, so skipped`;
      return `${row.label}: ${weight}, replacing ${Number(before)} lbs`;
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
