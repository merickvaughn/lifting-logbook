import type {
  CustomLiftResponse,
  ImportDelta,
  ImportKind,
  ImportPreview,
  ImportSpellingCollision,
} from '@lifting-logbook/types';
import { withChoice } from './columnMapping';
import { remainingCollisionRows } from './importReview';
import type { EditableMax } from './trainingMaxCommit';

/**
 * The import wizard's Review edits as pure transforms (#991): each takes the current value and
 * returns the next, so the reducer applies them and tests run them without React.
 */

/**
 * Resolves every ambiguous delta whose original (unedited) CSV text matches `matchOriginalLift` to
 * `liftId`, not just the row that triggered creation. A recurring unrecognized name (one CSV
 * export, one name, many set rows, #911) would otherwise force the lifter to create it once per
 * occurrence.
 *
 * `triggeringRowIndex` always resolves: it's the row whose Create click caused this. Every other
 * matching row resolves only if it's untouched or already agrees with `liftId`: batch-resolve is a
 * convenience for identical-text rows the lifter hasn't separately edited, not a license to
 * overwrite a different, deliberate remap still visible in that row's input (#911 review).
 *
 * A blank Lift cell also gives `originalLift === ''`. Matching on '' would batch-resolve every
 * other blank-cell row too, rows with nothing in common with the one typed into, so a blank name
 * resolves only its own row (#911 review, third pass). An excluded row isn't re-included: the
 * exclusion is enforced by filtering elsewhere, so it still passes every other check here.
 */
export function applyResolvedLift(
  overrides: ReadonlyMap<number, string>,
  deltas: readonly ImportDelta[],
  excludedKeys: ReadonlySet<string>,
  matchOriginalLift: string,
  liftId: string,
  triggeringRowIndex: number,
): Map<number, string> {
  const isBatchable = matchOriginalLift.trim() !== '';
  const next = new Map(overrides);
  for (const delta of deltas) {
    if (delta.rowIndex === undefined || delta.status !== 'ambiguous') continue;
    if (delta.rowIndex === triggeringRowIndex) {
      next.set(delta.rowIndex, liftId);
      continue;
    }
    if (!isBatchable) continue;
    if (excludedKeys.has(delta.key)) continue;
    if (delta.originalLift !== matchOriginalLift) continue;
    const existing = next.get(delta.rowIndex);
    if (existing === undefined || existing === liftId) next.set(delta.rowIndex, liftId);
  }
  return next;
}

/**
 * The selection after a click on `key`'s checkbox. With shift held, every row from the last one
 * clicked to this one, in the order `keys` lists them, is added; otherwise `key` toggles.
 */
export function toggleSelection(
  selected: ReadonlySet<string>,
  lastKey: string | null,
  key: string,
  shiftHeld: boolean,
  keys: readonly string[],
): Set<string> {
  const next = new Set(selected);
  if (shiftHeld && lastKey && lastKey !== key) {
    const a = keys.indexOf(lastKey);
    const b = keys.indexOf(key);
    const [lo, hi] = a < b ? [a, b] : [b, a];
    for (let i = lo; i <= hi; i++) {
      const k = keys[i];
      if (k) next.add(k);
    }
  } else if (next.has(key)) {
    next.delete(key);
  } else {
    next.add(key);
  }
  return next;
}

/**
 * Keeping a training-max collision row as a custom lift (#1135). The kept row goes on the list
 * under its new lift, and leaves the stored lift it was writing to, keeping any edit made to its
 * weight. A row that shared that lift, and was older, takes over from it, so every row's max is
 * stored.
 */
export function keepCollisionRow(
  maxes: EditableMax[] | null,
  keptSpellings: ReadonlySet<string>,
  collision: ImportSpellingCollision,
  row: ImportSpellingCollision['rows'][number],
  lift: Pick<CustomLiftResponse, 'id' | 'name'>,
): { maxes: EditableMax[] | null; keptSpellings: Set<string> } {
  const sharing = (rows: ImportSpellingCollision['rows']) => rows.filter((r) => r.lift === row.lift);
  const kept = new Set(keptSpellings).add(`${collision.key}|${row.spelling}`);
  const wasStored = sharing(remainingCollisionRows(collision, keptSpellings))[0]?.spelling === row.spelling;
  const [next] = sharing(remainingCollisionRows(collision, kept));
  if (!maxes) return { maxes, keptSpellings: kept };
  const current = maxes.find((r) => r.lift === row.lift);
  return {
    keptSpellings: kept,
    maxes: [
      ...(wasStored ? maxes.filter((r) => r.lift !== row.lift) : maxes),
      ...(wasStored && next
        ? [{ lift: row.lift, label: current?.label ?? collision.label, weight: String(next.weight), date: next.dateUpdated }]
        : []),
      wasStored && current
        ? { lift: lift.id, label: lift.name, weight: current.weight, date: current.date }
        : { lift: lift.id, label: lift.name, weight: String(row.weight), date: row.dateUpdated },
    ],
  };
}

/**
 * The editable training-max list Review starts from: the preview's create and update rows. The API
 * names a lift once, so rows stored separately for one lift would read the same (`Squat` stores as
 * back-squat, whose name is Back Squat). The list names them as the file did. Rows are most recent
 * first, so a stored lift takes its newest row's spelling.
 */
export function initialReviewMaxes(rows: ImportPreview): EditableMax[] {
  const spellingOf = new Map(
    (rows.spellingCollisions ?? []).flatMap((collision) =>
      new Set(collision.rows.map((row) => row.lift)).size > 1
        ? [...collision.rows].reverse().map((row) => [row.lift, row.spelling] as const)
        : [],
    ),
  );
  return (
    rows.deltas
      .filter((d) => d.kind === 'create' || d.kind === 'update')
      // A create or update row's key is the stored lift, with no duplicate suffix.
      .map((d) => ({ lift: d.key, label: spellingOf.get(d.key) ?? d.label, weight: d.after ?? '', date: d.date }))
  );
}

/** The lift-text maps Review pre-fills, as `prefillSuggestedLifts` takes and returns them. */
export interface LiftTextMaps {
  unknownLiftText: ReadonlyMap<string, string>;
  maxLiftText: ReadonlyMap<string, string>;
  liftOverrides: ReadonlyMap<number, string>;
}

/**
 * Pre-fills the catalog lift each unknown name most likely means (#1573). Nothing applies until
 * the commit, and only a row with no text of its own is filled, so returning to Review keeps what
 * the lifter typed or cleared. A name differing from a known lift only by case gets that lift, as
 * a lift record's row does at commit; the server's lookup is exact-case (#1575).
 */
export function prefillSuggestedLifts(
  maps: LiftTextMaps,
  rows: ImportPreview,
  destination: ImportKind | null,
  suggested: ReadonlyMap<string, string>,
  resolve: (raw: string) => string | undefined,
): LiftTextMaps {
  if (rows.unknownLifts) {
    const next = new Map(maps.unknownLiftText);
    for (const { spelling } of rows.unknownLifts) {
      const lift = suggested.get(spelling) ?? resolve(spelling);
      if (lift && !next.has(spelling)) next.set(spelling, lift);
    }
    return { ...maps, unknownLiftText: next };
  }
  if (destination === 'training-maxes') {
    const next = new Map(maps.maxLiftText);
    for (const [name, lift] of suggested) if (!next.has(name)) next.set(name, lift);
    return { ...maps, maxLiftText: next };
  }
  if (destination === 'lift-records') {
    const next = new Map(maps.liftOverrides);
    for (const d of rows.deltas) {
      const lift = d.originalLift !== undefined ? suggested.get(d.originalLift) : undefined;
      if (d.status === 'ambiguous' && d.rowIndex !== undefined && lift && !next.has(d.rowIndex)) {
        next.set(d.rowIndex, lift);
      }
    }
    return { ...maps, liftOverrides: next };
  }
  return maps;
}

/**
 * Pointing the column `sourceHeader` at `value` on Map columns. Picking the server's mapping
 * (`originalField`) again clears the override, unless another column has since taken that field.
 */
export function mapColumn(
  overrides: ReadonlyMap<string, string>,
  sourceHeader: string,
  value: string,
  originalField: string,
): Map<string, string> {
  const rest = new Map(overrides);
  rest.delete(sourceHeader);
  const taken = value !== '' && [...rest.values()].includes(value);
  return value !== originalField || taken ? withChoice(overrides, sourceHeader, value) : rest;
}

/**
 * Naming the column that holds a required field the file has no column for (#1442). One column
 * per field: whichever was chosen before is dropped.
 */
export function chooseColumnFor(
  overrides: ReadonlyMap<string, string>,
  field: string,
  header: string,
): Map<string, string> {
  const next = new Map(overrides);
  for (const [src, dest] of next.entries()) {
    if (dest === field) next.delete(src);
  }
  return header ? withChoice(next, header, field) : next;
}
