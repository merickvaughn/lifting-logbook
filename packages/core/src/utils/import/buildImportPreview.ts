import { ImportDelta, ImportPreview } from '@lifting-logbook/types';
import { LAST_SET_FIELDS, LAST_SET_HEADERS } from '../../constants/schema';
import { keptSetReps } from '../../constants/config';
import { formatGroupTiming, keptGroupTiming } from '../../services/sets/groupTiming';
import { formatWarmUp, formatWarmUpBasis, formatWarmUpPct, readWarmUp, warmUpBasisOf, warmUpLabel, warmUpSets } from '../../services/sets/warmUp';
import {
  LiftRecord,
  LiftingProgramSpec,
  StrengthGoalEntry,
  TrainingMax,
} from '../../models';
import { classifyImportRows } from './classifyAndCount';
import { goalValue } from './goalValue';
import { classifyLiftRecordRows, countChangedSkips } from './liftRecordNaturalKey';
import { normalizeAmrap } from './normalize-amrap';
import { formatDay, toIsoDate } from '../dates';
import { LiftImportSoftResult } from './validateLiftImportSoft';
import { onStoredTrainingMaxLifts } from './storedTrainingMaxLifts';
import { liftIdFor } from '../../catalog/liftIdentity';

/**
 * Pure before→after diff builders for the Smart Import preview step (#477).
 *
 * Each returns `{ creates, updates, skips, unresolved, deltas }` by comparing the incoming
 * (validated) rows against what is already stored, using the same key each
 * type's write path keys on. No I/O — the caller supplies the existing rows.
 *
 * Validation resolves a lift's name to its id, and rows are stored and keyed by that
 * id. `liftNames` (lift id → name, built-in and custom) turns it back into a name for
 * the labels a person reads (#1125, #1162); keys keep the id.
 */

type LiftNames = ReadonlyMap<string, string>;

/** A lift-records row as a person reads it, on the Review and Done steps. */
export function liftRecordLabel(r: LiftRecord, liftNames: LiftNames): string {
  return rowLabel(liftNames.get(r.lift) ?? r.lift, r);
}

/**
 * `<lift> · macrocycle M workout W set S (Mar 3, 2025)`, the date in the app's format (#3373). A
 * number the file doesn't give, which only the Assign step allows (#1253), is left out rather than
 * shown as `NaN`, and so is a date it doesn't give.
 */
function rowLabel(lift: string, r: LiftRecord): string {
  const numbered = (name: string, n: number) => (Number.isFinite(n) ? `${name} ${n} ` : '');
  const day = Number.isNaN(r.date.getTime()) ? '' : ` (${formatDay(toIsoDate(r.date))})`;
  return `${lift} · ${numbered('macrocycle', r.macrocycleNum)}${numbered('workout', r.workoutNum)}set ${r.setNum}${day}`;
}

function tally(deltas: ImportDelta[]): ImportPreview {
  // Incomplete and ambiguous rows are 'create' deltas so REVIEW can offer fixes,
  // but the commit rejects them until they're resolved, so they aren't creates (#1114).
  const isUnresolved = (d: ImportDelta) => d.status === 'incomplete' || d.status === 'ambiguous';
  return {
    creates: deltas.filter((d) => d.kind === 'create' && !isUnresolved(d)).length,
    updates: deltas.filter((d) => d.kind === 'update').length,
    // A row with no date (#1253) is left out, not skipped as already stored.
    skips: deltas.filter((d) => d.kind === 'skip' && d.status !== 'undated').length,
    unresolved: deltas.filter(isUnresolved).length,
    deltas,
  };
}

/**
 * Disambiguates a delta's *display* key when the same natural key is yielded
 * more than once in one preview pass. Since issue #884, `classifyImportRows`
 * yields an in-batch duplicate as an explicit skip (previously dropped
 * silently), so `deltas` can now contain two entries sharing a `key` — and
 * the web import wizard uses `ImportDelta.key` as React list identity and as
 * Set membership for include/exclude selection, both of which require
 * uniqueness (a duplicate key otherwise makes toggling one row also toggle
 * the other, and confuses React's reconciliation). `seenCounts` is scoped to
 * one preview call by the caller; the first occurrence of a key is left
 * unsuffixed so the common (non-duplicate) case is unaffected.
 */
function dedupeDisplayKey(key: string, seenCounts: Map<string, number>): string {
  const count = seenCounts.get(key) ?? 0;
  seenCounts.set(key, count + 1);
  return count === 0 ? key : `${key}#${count}`;
}

/** Natural key for a program-spec row: `week:offset:lift:order`. */
export function programSpecNaturalKey(r: {
  week: number;
  offset: number;
  lift: string;
  order: number;
}): string {
  return `${r.week}:${r.offset}:${r.lift}:${r.order}`;
}

/** Inverse of {@link programSpecNaturalKey}. Returns null for malformed keys. */
export function parseProgramSpecNaturalKey(
  key: string,
): { week: number; offset: number; lift: string; order: number } | null {
  const parts = key.split(':');
  if (parts.length < 4) return null;
  const week = parseInt(parts[0] ?? '', 10);
  const offset = parseInt(parts[1] ?? '', 10);
  const order = parseInt(parts[parts.length - 1] ?? '', 10);
  const lift = parts.slice(2, parts.length - 1).join(':');
  if (isNaN(week) || isNaN(offset) || isNaN(order) || !lift) return null;
  return { week, offset, lift, order };
}

/**
 * Lift records are append-only: a row either creates or skips, counted against
 * `existing` (the sets stored on the file's dates and lifts, under any program) and
 * the file's earlier rows, as {@link classifyLiftRecordRows} describes.
 */
export function buildLiftRecordsPreview(
  incoming: LiftRecord[],
  existing: LiftRecord[],
): ImportPreview {
  const deltas: ImportDelta[] = [];
  const seenCounts = new Map<string, number>();

  const classified = classifyLiftRecordRows(incoming, (r) => r, existing);
  for (const { row: r, kind, key } of classified) {
    const displayKey = dedupeDisplayKey(key, seenCounts);
    const label = rowLabel(r.lift, r);
    const value = `${r.weight} × ${r.reps}`;
    deltas.push(
      kind === 'skip'
        ? { key: displayKey, label, kind, before: value, after: value }
        : { key: displayKey, label, kind, after: value },
    );
  }
  return { ...tally(deltas), changed: countChangedSkips(classified, (r) => r) };
}

/**
 * Phase 3: lift-records preview that includes soft-validation rows (incomplete /
 * ambiguous) with status tags, enabling the interactive REVIEW step. Valid rows
 * are classified as create/skip; incomplete and ambiguous rows appear as 'create'
 * with their respective status so the REVIEW step can offer in-line fixes.
 */
export function buildLiftRecordsPreviewSoft(
  softResult: LiftImportSoftResult,
  existing: LiftRecord[],
  liftNames: LiftNames,
): ImportPreview {
  const deltas: ImportDelta[] = [];
  const seenCounts = new Map<string, number>();

  // Valid rows — normal create/skip classification
  const classified = classifyLiftRecordRows(softResult.validRows, ({ record }) => record, existing);
  for (const { row: { record: r, rowIndex }, kind, key } of classified) {
    const displayKey = dedupeDisplayKey(key, seenCounts);
    const label = liftRecordLabel(r, liftNames);
    const value = `${r.weight} × ${r.reps}`;
    deltas.push(
      kind === 'skip'
        ? { key: displayKey, label, kind, before: value, after: value, rowIndex }
        : { key: displayKey, label, kind, after: value, rowIndex },
    );
  }

  // Incomplete rows — tag with status so REVIEW can filter/highlight them
  for (const { rowIndex, errors } of softResult.incomplete) {
    const key = `__incomplete_${rowIndex}`;
    const label = `Row ${rowIndex} (incomplete)`;
    // The row has no `after`, so its first error's message is the only thing Review can show to
    // say what is wrong with it (#1402).
    const message = errors[0]?.message;
    deltas.push({
      key,
      label,
      kind: 'create',
      status: 'incomplete',
      rowIndex,
      ...(message !== undefined ? { message } : {}),
    });
  }

  // Rows with no date, under the Assign step (#1253): left out of the import, so they write
  // nothing. Listed so Review can show them, and so the lifter can exclude them.
  for (const { rowIndex } of softResult.undated) {
    deltas.push({ key: `__undated_${rowIndex}`, label: `Row ${rowIndex} (no date)`, kind: 'skip', status: 'undated', rowIndex });
  }

  // Ambiguous rows — tag with status and original lift name for autocomplete
  for (const { record: r, rowIndex, originalLift } of softResult.ambiguous) {
    const key = `__ambiguous_${rowIndex}`;
    const value = `${r.weight} × ${r.reps}`;
    const label = rowLabel(originalLift, r);
    deltas.push({
      key,
      label,
      kind: 'create',
      after: value,
      status: 'ambiguous',
      rowIndex,
      originalLift,
    });
  }

  return { ...tally(deltas), changed: countChangedSkips(classified, ({ record }) => record) };
}

/**
 * Outcome of importing a single (deduped) upsert-by-lift row against stored data.
 * The create/update/skip *decision* lives here so the preview builders and the
 * repository commit methods classify identically — preview and commit can never
 * disagree on the counts (issue #488).
 */
export type ImportRowKind = 'create' | 'update' | 'skip';

/** Classify one training-max row vs the stored maxes (keyed by lift). */
export function trainingMaxRowKind(
  m: TrainingMax,
  existingByLift: Map<string, number>,
): ImportRowKind {
  const before = existingByLift.get(m.lift);
  if (before === undefined) return 'create';
  // Both sides are numeric weights (Float -> number); compare numerically rather
  // than by string coercion, which would misclassify e.g. 300.10 vs 300.1 as an
  // update. The string form is only needed for the before/after display values.
  return before === m.weight ? 'skip' : 'update';
}

/**
 * Moves each lift's most recent row ahead of its older rows (#1117). A file can
 * name one lift twice, e.g. `OH Press-HV` from 2024 and `OH Press` from 2026, which
 * both resolve to overhead-press. `classifyImportRows` keeps the first row for a
 * key and skips the rest, so every training-max preview and commit path passes its
 * rows through here, and the row kept is the newest rather than whichever the file
 * lists first. Rows dated the same day keep file order. Input with no duplicate
 * lift comes back in its original order.
 */
export function latestTrainingMaxFirst(maxes: readonly TrainingMax[]): TrainingMax[] {
  const latestByLift = new Map<string, TrainingMax>();
  for (const m of maxes) {
    const latest = latestByLift.get(m.lift);
    if (!latest || m.dateUpdated.getTime() > latest.dateUpdated.getTime()) {
      latestByLift.set(m.lift, m);
    }
  }
  return [...latestByLift.values(), ...maxes.filter((m) => latestByLift.get(m.lift) !== m)];
}

/** Classify one strength-goal row vs the stored goals (keyed by lift). */
export function strengthGoalRowKind(
  g: StrengthGoalEntry,
  existingByLift: Map<string, StrengthGoalEntry>,
): ImportRowKind {
  const prior = existingByLift.get(g.lift);
  if (!prior) return 'create';
  return goalValue(prior) === goalValue(g) ? 'skip' : 'update';
}

/**
 * Training maxes upsert by `lift`: create if absent, update if the weight differs, else skip. A row
 * names the lift's stored max as the write will ({@link onStoredTrainingMaxLifts}, #3303).
 */
export function buildTrainingMaxPreview(
  incoming: TrainingMax[],
  existing: TrainingMax[],
  liftNames: LiftNames,
): ImportPreview {
  const existingByLift = new Map(existing.map((m) => [m.lift, m.weight]));
  const deltas: ImportDelta[] = [];
  const seenCounts = new Map<string, number>();
  // The file's own spelling of each row written under a stored max spelled another way, so
  // Preview can name both (#3518). The parser already turns a slot-map name into its id, so a
  // bare id isn't the file's spelling and isn't kept. Rows pair by index, and the map is read by
  // the rows `latestTrainingMaxFirst` hands back, which are these same objects.
  const onStored = onStoredTrainingMaxLifts(incoming, existing);
  const fileLift = new Map<TrainingMax, string>();
  onStored.forEach((m, i) => {
    const written = incoming[i]?.lift;
    if (written !== undefined && written !== m.lift && written !== liftIdFor(written)) fileLift.set(m, written);
  });

  for (const { row: m, kind, key } of classifyImportRows(
    latestTrainingMaxFirst(onStored),
    (m) => m.lift,
    (m) => trainingMaxRowKind(m, existingByLift),
  )) {
    const displayKey = dedupeDisplayKey(key, seenCounts);
    const label = liftNames.get(m.lift) ?? m.lift;
    const after = `${m.weight}`;
    const before = existingByLift.get(m.lift);
    // The parser stores the file's day as UTC midnight, so this is that day.
    const date = toIsoDate(m.dateUpdated);
    const spelled = fileLift.get(m);
    deltas.push({
      key: displayKey,
      label,
      kind,
      ...(before === undefined ? {} : { before: `${before}` }),
      after,
      date,
      ...(spelled === undefined ? {} : { fileLift: spelled }),
    });
  }
  return tally(deltas);
}

/**
 * Strength goals upsert by `lift`: create if absent, update if any field differs, else skip.
 * A delta's `rowIndex` is the row's position in `incoming`, so `incoming` must be every parsed
 * row, in order, for it to name the same row at commit.
 */
export function buildStrengthGoalPreview(
  incoming: StrengthGoalEntry[],
  existing: StrengthGoalEntry[],
  liftNames: LiftNames,
): ImportPreview {
  const existingByLift = new Map(existing.map((g) => [g.lift, g]));
  const deltas: ImportDelta[] = [];
  const seenCounts = new Map<string, number>();

  let rowIndex = 0;
  for (const { row: g, kind, key } of classifyImportRows(
    incoming,
    (g) => g.lift,
    (g) => strengthGoalRowKind(g, existingByLift),
  )) {
    rowIndex += 1;
    const displayKey = dedupeDisplayKey(key, seenCounts);
    const label = liftNames.get(g.lift) ?? g.lift;
    const after = goalValue(g);
    const prior = existingByLift.get(g.lift);
    deltas.push(
      prior
        ? { key: displayKey, label, kind, before: goalValue(prior), after, rowIndex }
        : { key: displayKey, label, kind, after, rowIndex },
    );
  }
  return tally(deltas);
}

/**
 * A row's warm-up as the preview names it (#2697): its sets (`, warm-up 40%×5, 50%×4`), a ramp
 * by name with its sets, and `of the training max` when that is what they are of, or '' when it
 * has none (#1948: a blank cell read `5×10 @ ,`).
 */
function warmUpText(r: LiftingProgramSpec): string {
  const warmUp = readWarmUp(r.warmUpPct);
  if (warmUp.kind === 'none') return '';
  const sets = warmUpSets(warmUp).map((s) => `${formatWarmUpPct(s.pct)}%×${s.reps}`).join(', ');
  const named = warmUp.kind === 'ramp' ? `${warmUpLabel(warmUp)} (${sets})` : sets;
  const of = warmUpBasisOf(r) === 'training_max' ? ' of the training max' : '';
  return `, warm-up ${named}${of}`;
}

function specValue(r: LiftingProgramSpec): string {
  const amrap = normalizeAmrap(r.amrap) ? ' AMRAP' : '';
  return `${r.sets}×${r.reps}${amrap}${warmUpText(r)}`;
}

/**
 * Canonical serialization of a program-spec row's writable fields (everything
 * except its natural key). Preview and commit both compare on this string so the
 * "update vs skip" decision is identical in both places.
 */
export function programSpecComparable(r: LiftingProgramSpec): string {
  const amrap = normalizeAmrap(r.amrap);
  return JSON.stringify({
    increment: r.increment,
    sets: r.sets,
    reps: r.reps,
    amrap,
    // As the database writes it (#2697), so a stored `0.4,0.5,0.6` matches a file's `40x5, 50x4, 60x3`.
    warmUpPct: formatWarmUp(readWarmUp(r.warmUpPct)),
    warmUpBasis: warmUpBasisOf(r),
    wtDecrementPct: r.wtDecrementPct,
    activation: r.activation,
    // No week type is a training week, as the parser fills a blank cell and the app reads it (#1947).
    weekType: r.weekType ?? 'training',
    loadPct: r.loadPct ?? null,
    // Null and false both move the max (#1527), so a blank cell matches a stored false.
    holdsMax: r.holdsMax === true,
    group: r.group ?? null,
    groupTiming: r.groupTiming ? formatGroupTiming(r.groupTiming) : null,
    lastSet: lastSetComparable(r.lastSet),
    // Absent and empty are both none (#1539).
    modifications: r.modifications ?? [],
    // Null and false both descend (#1819), and absent and empty are both no per-set targets.
    ascending: r.ascending === true,
    setReps: r.setReps && r.setReps.length > 0 ? r.setReps : null,
  });
}

/**
 * A last-set plan as the preview compares it (#1740): each of its fields in one order, a field the
 * plan leaves out as null, so a stored plan and a file's equal one compare equal, and a field added
 * to the plan is compared without another change here.
 */
function lastSetComparable(plan: LiftingProgramSpec['lastSet']): unknown[] | null {
  return plan ? LAST_SET_FIELDS.map((field) => plan[field] ?? null) : null;
}

/** Classify one program-spec row vs the stored rows (keyed by natural key). */
export function programSpecRowKind(
  r: LiftingProgramSpec,
  existingByKey: Map<string, LiftingProgramSpec>,
): ImportRowKind {
  const prior = existingByKey.get(programSpecNaturalKey(r));
  if (!prior) return 'create';
  return programSpecComparable(prior) === programSpecComparable(withStoredColumns(r, prior))
    ? 'skip'
    : 'update';
}

/**
 * A file's row as the commit would store it: a column the file leaves out keeps the stored value,
 * so the row can't differ on it. That is so for `Load %` (#1526), `Holds Max?` (#1527), `Group`
 * (#1739), `Group Timing` (#2064), `Last Set` (#1740), `Modifications` (#1539), `Ascending?`,
 * `Set Reps` (#1819) and `Warm-Up Of` (#2697). A kept group timing is kept only on a row still in a group
 * ({@link keptGroupTiming}).
 */
function withStoredColumns(
  r: LiftingProgramSpec,
  prior: LiftingProgramSpec,
): LiftingProgramSpec {
  const group = r.group === undefined ? prior.group ?? null : r.group;
  return {
    ...r,
    ...(r.loadPct === undefined && { loadPct: prior.loadPct ?? null }),
    ...(r.holdsMax === undefined && { holdsMax: prior.holdsMax ?? null }),
    group,
    groupTiming: keptGroupTiming(r.groupTiming, prior.groupTiming, group, prior.group),
    ...(r.lastSet === undefined && { lastSet: prior.lastSet ?? null }),
    ...(r.modifications === undefined && { modifications: prior.modifications ?? [] }),
    ...(r.ascending === undefined && { ascending: prior.ascending ?? null }),
    ...(r.setReps === undefined && { setReps: keptSetReps(prior.setReps, r.sets) ?? null }),
    ...(r.warmUpBasis === undefined && { warmUpBasis: prior.warmUpBasis ?? null }),
  };
}

/** The compared columns {@link specValue} doesn't show, by CSV header, each as a delta prints it. */
const UNSUMMARIZED_COLUMNS: ReadonlyArray<
  readonly [header: string, value: (r: LiftingProgramSpec) => unknown]
> = [
  ['Increment', (r) => r.increment],
  ['WT Decrement %', (r) => r.wtDecrementPct],
  ['Activation', (r) => r.activation],
  ['Week Type', (r) => r.weekType ?? 'training'],
  ['Load %', (r) => r.loadPct],
  ['Holds Max?', (r) => (r.holdsMax === true ? 'TRUE' : 'FALSE')],
  ['Group', (r) => r.group],
  ['Group Timing', (r) => (r.groupTiming ? formatGroupTiming(r.groupTiming) : undefined)],
  ['Modifications', (r) => r.modifications?.join(';')],
  ['Ascending?', (r) => (r.ascending === true ? 'TRUE' : 'FALSE')],
  ['Set Reps', (r) => r.setReps?.join(',')],
  // A warm-up says what it is of in the summary (#2697); a row with none says it here, so a basis
  // change alone never reads alike on both sides.
  ['Warm-Up Of', (r) => (readWarmUp(r.warmUpPct).kind === 'none' ? formatWarmUpBasis(warmUpBasisOf(r)) : undefined)],
  ...LAST_SET_FIELDS.map(
    (field) => [LAST_SET_HEADERS[field], (r: LiftingProgramSpec) => r.lastSet?.[field]] as const,
  ),
];

/**
 * An update's before and after (#1932): the summary, then each column the summary doesn't show
 * that differs, by name, so the two sides never read alike for a row that will change.
 */
function updateValues(
  r: LiftingProgramSpec,
  prior: LiftingProgramSpec,
): { before: string; after: string } {
  const incoming = withStoredColumns(r, prior);
  const was: string[] = [];
  const now: string[] = [];
  for (const [header, value] of UNSUMMARIZED_COLUMNS) {
    const a = String(value(prior) ?? '') || 'none';
    const b = String(value(incoming) ?? '') || 'none';
    if (a === b) continue;
    was.push(`${header} ${a}`);
    now.push(`${header} ${b}`);
  }
  // An unchanged summary is left off both sides, so only what changes shows (#1948).
  const beforeSummary = specValue(prior);
  const afterSummary = specValue(incoming);
  if (beforeSummary !== afterSummary || was.length === 0) {
    was.unshift(beforeSummary);
    now.unshift(afterSummary);
  }
  return { before: was.join(', '), after: now.join(', ') };
}

/**
 * A new row from a file with no `Warm-Up Of` column, with the program's basis (#2697): the commit
 * stores it so, as every row of a program has one basis.
 */
function withProgramBasis(r: LiftingProgramSpec, existing: LiftingProgramSpec[]): LiftingProgramSpec {
  const first = existing[0];
  return r.warmUpBasis === undefined && first ? { ...r, warmUpBasis: first.warmUpBasis ?? null } : r;
}

/**
 * Program-spec rows upsert by natural key: create if absent, update if config differs, else skip.
 * A delta's `rowIndex` is the row's position in `incoming`, so `incoming` must be every parsed
 * row, in order, for it to name the same row at commit. `liftLabel` names a row's lift in its
 * label, so a `complex:<id>` row can read by the complex's name.
 */
export function buildProgramSpecPreview(
  incoming: LiftingProgramSpec[],
  existing: LiftingProgramSpec[],
  liftLabel: (lift: string) => string = (lift) => lift,
): ImportPreview {
  const existingByKey = new Map(existing.map((r) => [programSpecNaturalKey(r), r]));
  const deltas: ImportDelta[] = [];
  const seenCounts = new Map<string, number>();

  let rowIndex = 0;
  for (const { row: r, kind, key } of classifyImportRows(
    incoming,
    programSpecNaturalKey,
    (r) => programSpecRowKind(r, existingByKey),
  )) {
    rowIndex += 1;
    // Lookup uses the true natural key `key`, not the disambiguated display
    // key below — an in-batch duplicate still describes the same stored (or
    // about-to-be-created) spec row as its first occurrence.
    const prior = existingByKey.get(key);
    const displayKey = dedupeDisplayKey(key, seenCounts);
    // The day, as the program editor numbers it, so rows on different days don't share a label
    // (#1948). `week` lets Review group rows under a heading.
    const label = `Week ${r.week}, Day ${r.offset + 1} · ${liftLabel(r.lift)} (#${r.order})`;
    const week = r.week;
    deltas.push(
      prior
        ? { key: displayKey, label, kind, ...updateValues(r, prior), rowIndex, week }
        : { key: displayKey, label, kind, after: specValue(withProgramBasis(r, existing)), rowIndex, week },
    );
  }
  // Rows parse in day order, so a week's rows were split across the list; a stable sort by week
  // keeps each week together under its heading, days in order within it (#1948). `rowIndex`
  // still names each row's place in `incoming`.
  deltas.sort((a, b) => (a.week ?? 0) - (b.week ?? 0));
  return tally(deltas);
}
