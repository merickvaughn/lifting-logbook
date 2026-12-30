import { IMPORT_LIFT_ALIASES, liftIdFor } from '@lifting-logbook/core';
import type {
  CustomLiftResponse,
  ImportDelta,
  ImportGoalSpellingCollision,
  ImportKind,
  ImportPreview,
  ImportSpellingCollision,
  ImportUnknownLift,
} from '@lifting-logbook/types';
import { naturalKeyOf, type EditableMax } from './trainingMaxCommit';

/**
 * What the import wizard's Review step derives from the preview and the lifter's edits (#991):
 * which rows show, which lift each row's text names, and what still blocks Next. Every function
 * here is pure; the wizard memoizes them on the inputs they take.
 */

export type ReviewFilter = 'all' | 'new' | 'updates' | 'skips' | 'incomplete' | 'ambiguous' | 'needs-lift';

function filterDeltas(deltas: ImportDelta[], filter: ReviewFilter): ImportDelta[] {
  if (filter === 'all') return deltas;
  if (filter === 'incomplete') return deltas.filter((d) => d.status === 'incomplete');
  if (filter === 'ambiguous') return deltas.filter((d) => d.status === 'ambiguous');
  if (filter === 'new') return deltas.filter((d) => d.kind === 'create' && !d.status);
  if (filter === 'updates') return deltas.filter((d) => d.kind === 'update' && !d.status);
  if (filter === 'skips') return deltas.filter((d) => d.kind === 'skip');
  return deltas;
}

/**
 * The rows the Review table shows. 'needs-lift' lists the rows that needed a lift when the lifter
 * asked to see them. It's a snapshot so a row doesn't vanish mid-typing the moment its text first
 * matches a known lift ("Squat" on the way to "Squat (paused)").
 */
export function visibleDeltas(
  deltas: ImportDelta[],
  filter: ReviewFilter,
  needsLiftSnapshot: ReadonlySet<string>,
): ImportDelta[] {
  if (filter === 'needs-lift') return deltas.filter((d) => needsLiftSnapshot.has(d.key));
  return filterDeltas(deltas, filter);
}

// The server's position key leaves a same-keyed row alone (#1123). An API rolled back to
// before that has no rowIndex and matches the bare natural key.
export function excludeKeyFor(delta: ImportDelta): string {
  return delta.rowIndex !== undefined ? `__row_${delta.rowIndex}` : naturalKeyOf(delta);
}

// Sorted, because undoing and redoing a remap changes its insertion order but not its meaning.
export function columnOverridesKey(overrides: Record<string, string>): string {
  return JSON.stringify(Object.entries(overrides).sort(([a], [b]) => a.localeCompare(b)));
}

export const NO_COLUMN_OVERRIDES = columnOverridesKey({});

/** The lift names a row's text can resolve to, built from the built-in aliases and the lifter's custom lifts. */
export interface LiftLookup {
  /**
   * Every string an ambiguous-row remap can resolve to via an EXACT-case match: every canonical
   * alias, plus this user's own custom lift names and ids. buildEffectiveSlotMap only lets
   * DEFAULT_SLOT_MAP win on an exact-case collision — a custom lift named "squat" (lowercase) is a
   * genuinely distinct, reachable key from the canonical "Squat", not a duplicate — so exact match
   * must be checked, and must win, before ever falling back to `canonical`'s case-insensitive
   * lookup (#911 review, third pass).
   */
  exact: ReadonlySet<string>;
  /**
   * Case-insensitive lookup (lowercased text -> canonical-cased form) of every value a remap can
   * already resolve to without creating anything new (#911). Built-in aliases are added first so
   * they always win a case-insensitive collision with a custom lift's name, mirroring
   * buildEffectiveSlotMap's own precedence rule server-side.
   */
  canonical: ReadonlyMap<string, string>;
  /** A remap stores a custom lift's id once it's created. Its name, to show instead. */
  customNames: ReadonlyMap<string, string>;
  /**
   * Names that fit more than one lift once case is ignored: a custom lift sharing its lowercased
   * name with a built-in alias or another custom lift. Text in a different case can't choose
   * between them, so the lifter has to.
   */
  caseTied: ReadonlySet<string>;
}

export function buildLiftLookup(customLifts: readonly CustomLiftResponse[]): LiftLookup {
  const exact = new Set<string>(IMPORT_LIFT_ALIASES);
  const canonical = new Map<string, string>();
  for (const alias of IMPORT_LIFT_ALIASES) canonical.set(alias.toLowerCase(), alias);
  const aliases = new Set(IMPORT_LIFT_ALIASES.map((alias) => alias.toLowerCase()));
  const seen = new Set<string>();
  const caseTied = new Set<string>();
  for (const lift of customLifts) {
    exact.add(lift.name);
    exact.add(lift.id);
    const nameKey = lift.name.toLowerCase();
    if (!canonical.has(nameKey)) canonical.set(nameKey, lift.name);
    canonical.set(lift.id.toLowerCase(), lift.id);
    if (aliases.has(nameKey) || seen.has(nameKey)) caseTied.add(nameKey);
    seen.add(nameKey);
  }
  return { exact, canonical, customNames: new Map(customLifts.map((lift) => [lift.id, lift.name])), caseTied };
}

/**
 * The value a commit must send for a row's lift text, or undefined if the server wouldn't
 * recognize it. An exact match wins, because the server's slot-map lookup is exact-case (#911
 * review, third pass). Only text that matches nothing exactly falls back to the case-insensitive
 * canonical form. A lift named only in a remap input can't be committed until it's created.
 */
export function resolveLiftValue(lookup: LiftLookup, raw: string): string | undefined {
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  if (lookup.exact.has(trimmed)) return trimmed;
  const lower = trimmed.toLowerCase();
  if (lookup.caseTied.has(lower)) return undefined;
  return lookup.canonical.get(lower);
}

/**
 * A row's current lift text: its override, or the file's text if it has none. `??` matters: a
 * cleared input ('') must not fall back to the file's text.
 */
export function rowLiftText(liftOverrides: ReadonlyMap<number, string>, d: ImportDelta): string {
  return (d.rowIndex !== undefined ? liftOverrides.get(d.rowIndex) : undefined) ?? d.originalLift ?? '';
}

type Resolve = (raw: string) => string | undefined;

/**
 * Rows the commit would reject until they're fixed or excluded (#1114). d.status never changes
 * once a row is flagged, so whether an ambiguous row is fixed has to be worked out from its
 * current text.
 */
export function reviewCounts(
  deltas: readonly ImportDelta[],
  excludedKeys: ReadonlySet<string>,
  textOf: (d: ImportDelta) => string,
  resolve: Resolve,
): { needsLiftKeys: Set<string>; incomplete: number; excluded: number } {
  const counts = { needsLiftKeys: new Set<string>(), incomplete: 0, excluded: 0 };
  for (const d of deltas) {
    if (excludedKeys.has(d.key)) {
      counts.excluded += 1;
      continue;
    }
    if (d.status === 'incomplete') {
      counts.incomplete += 1;
    } else if (d.status === 'ambiguous' && !(d.rowIndex !== undefined && resolve(textOf(d)))) {
      counts.needsLiftKeys.add(d.key);
    }
  }
  return counts;
}

/**
 * The lift each mapped training max commits as, and how many listed maxes hold text that names no
 * lift, which blocks Next until it's fixed or cleared. A row left blank keeps the file's name
 * (#1512).
 *
 * A mapped row can also land on a lift another row of the commit sets: a listed max, or an
 * unchanged row the commit sends back as a skip. The server keeps one row per lift, picked by date
 * and file order, so one max would silently go. Such a row is held, naming the other, until one of
 * them changes (#1512 review). Lifts compare by catalog id, as the spelling collisions do (#1135).
 */
export function mapMaxLifts(
  reviewMaxes: readonly EditableMax[] | null,
  maxLiftText: ReadonlyMap<string, string>,
  excludedKeys: ReadonlySet<string>,
  deltas: readonly ImportDelta[],
  resolve: Resolve,
): { mappedMaxLifts: Map<string, string>; unmatchedMaxCount: number; maxLiftClashes: Map<string, string> } {
  const mapped = new Map<string, string>();
  let unmatched = 0;
  for (const row of reviewMaxes ?? []) {
    const text = maxLiftText.get(row.lift)?.trim();
    if (!text || excludedKeys.has(row.lift)) continue;
    const resolved = resolve(text);
    if (resolved) mapped.set(row.lift, resolved);
    else unmatched += 1;
  }
  // Every row the commit sends as its lift's newest, as trainingMaxCommitRows picks them.
  const listed = new Set((reviewMaxes ?? []).map((row) => row.lift));
  const sent = [
    ...(reviewMaxes ?? [])
      .filter((row) => !excludedKeys.has(row.lift) && Number(row.weight) > 0)
      .map((row) => ({ key: row.lift, label: row.label, lift: mapped.get(row.lift) ?? row.lift })),
    ...deltas
      .filter((d) => d.kind === 'skip' && d.key === naturalKeyOf(d) && !listed.has(d.key) && !excludedKeys.has(d.key))
      .map((d) => ({ key: d.key, label: d.label, lift: d.key })),
  ];
  const clashes = new Map<string, string>();
  // Only a mapped row the commit sends can clash: a cleared weight isn't sent.
  for (const { key, lift } of sent.filter((row) => mapped.has(row.key))) {
    const other = sent.find((row) => row.key !== key && liftIdFor(row.lift) === liftIdFor(lift));
    if (other) clashes.set(key, other.label);
  }
  return { mappedMaxLifts: mapped, unmatchedMaxCount: unmatched, maxLiftClashes: clashes };
}

/**
 * The names a program-spec, complexes or goal file uses that the app doesn't know, less any whose
 * rows are all excluded, since such a name needs nothing (#1575).
 */
export function pendingUnknownLifts(
  unknownLifts: readonly ImportUnknownLift[] | undefined,
  excludedKeys: ReadonlySet<string>,
): ImportUnknownLift[] {
  return (unknownLifts ?? []).filter(({ keys }) => keys.some((key) => !excludedKeys.has(key)));
}

/**
 * The lift each pending unknown name maps to, which the commit sends as `liftNames`, and how many
 * are still unmapped, which holds Next: the commit refuses a program or goal row naming no lift,
 * and skips a complex (#1575).
 */
export function mapUnknownLifts(
  pending: readonly ImportUnknownLift[],
  unknownLiftText: ReadonlyMap<string, string>,
  resolve: Resolve,
): { mappedUnknownLifts: Map<string, string>; unmappedUnknownCount: number } {
  const mapped = new Map<string, string>();
  for (const { spelling } of pending) {
    const resolved = resolve(unknownLiftText.get(spelling) ?? '');
    if (resolved) mapped.set(spelling, resolved);
  }
  return { mappedUnknownLifts: mapped, unmappedUnknownCount: pending.length - mapped.size };
}

/**
 * Each file spelling Review mapped to a lift, which the commit can save as an alias so the next
 * import resolves it by itself (#1574): an ambiguous lift record's, an unrecognised training max's,
 * or an unknown name of a program-spec, complexes or goal file (#1575). A spelling whose rows map
 * to different lifts is left out, since it can't mean both. The checkbox sits on a spelling's first
 * lift-record row only, as one choice per spelling.
 */
export function rememberableLifts(input: {
  destination: ImportKind | null;
  mappedMaxLifts: ReadonlyMap<string, string>;
  mappedUnknownLifts: ReadonlyMap<string, string>;
  deltas: readonly ImportDelta[];
  excludedKeys: ReadonlySet<string>;
  exactKnownLiftKeys: ReadonlySet<string>;
  textOf: (d: ImportDelta) => string;
  resolve: Resolve;
}): { rememberableLifts: Map<string, string>; rememberRowKeys: Set<string> } {
  const { destination, deltas, excludedKeys, exactKnownLiftKeys, textOf, resolve } = input;
  // Only a program-spec, complexes or goal preview lists unknown names, so for any other kind
  // `mappedUnknownLifts` is empty.
  const mapped = new Map<string, string>(
    destination === 'training-maxes' ? input.mappedMaxLifts : input.mappedUnknownLifts,
  );
  const firstRows = new Map<string, string>();
  if (destination === 'lift-records') {
    const split = new Set<string>();
    for (const d of deltas) {
      const spelling = d.originalLift;
      if (d.status !== 'ambiguous' || !spelling || excludedKeys.has(d.key) || exactKnownLiftKeys.has(spelling)) continue;
      const lift = resolve(textOf(d));
      if (lift === undefined) continue;
      if (mapped.has(spelling) && mapped.get(spelling) !== lift) split.add(spelling);
      mapped.set(spelling, lift);
      if (!firstRows.has(spelling)) firstRows.set(spelling, d.key);
    }
    for (const spelling of split) mapped.delete(spelling);
  }
  return { rememberableLifts: mapped, rememberRowKeys: new Set(firstRows.values()) };
}

/** Goal rows spelling one lift differently, by row position (#1169). */
export function goalRowSpellings(preview: ImportPreview | null): Map<number, string> {
  return new Map(
    (preview?.goalSpellingCollisions ?? []).flatMap((collision) =>
      collision.rows.flatMap((row) => row.rowIndexes.map((i) => [i, row.spelling] as const)),
    ),
  );
}

/** A spelling collision's rows the lifter hasn't kept as custom lifts, kept as `key|spelling` (#1135). */
export function remainingCollisionRows(
  collision: ImportSpellingCollision,
  kept: ReadonlySet<string>,
): ImportSpellingCollision['rows'] {
  return collision.rows.filter((row) => !kept.has(`${collision.key}|${row.spelling}`));
}

/**
 * A goal collision's spellings as excluding rows leaves them. An excluded row isn't written, so a
 * spelling shows its first row still included, and the first of those is the one stored.
 */
export function writtenGoalRows(
  collision: ImportGoalSpellingCollision,
  deltas: readonly ImportDelta[],
  excludedKeys: ReadonlySet<string>,
): ImportGoalSpellingCollision['rows'] {
  const included = new Map(deltas.filter((d) => !excludedKeys.has(d.key)).map((d) => [d.rowIndex, d] as const));
  return collision.rows
    .flatMap((row) => {
      const rowIndex = row.rowIndexes.find((i) => included.has(i));
      if (rowIndex === undefined) return [];
      return [{ row: { ...row, value: included.get(rowIndex)?.after ?? row.value }, rowIndex }];
    })
    .sort((a, b) => a.rowIndex - b.rowIndex)
    .map(({ row }) => row);
}

/** A spelling-collision row as the warning names it (#1135, #1169). */
export interface CollisionRow {
  spelling: string;
  /** The stored `lift` this row writes to. Two rows can share one, and the first stores. */
  lift: string;
  /** What the row sets, as the warning shows it: `300 lbs`. */
  value: string;
  date?: string;
}

const list = (names: readonly string[]) =>
  `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;

/** Which file's rows collide: a training-max file's or a strength-goal file's. */
export type CollisionKind = 'max' | 'goal';

// Maxes and goals differ in which row wins a shared lift, and in who reads them.
const COPY: Record<CollisionKind, { stored: string; separate: string }> = {
  max: {
    stored: 'most recent max',
    separate:
      'Their maxes are stored separately, but a program uses one of them for this lift, and not always the most recent.',
  },
  goal: {
    stored: 'first goal',
    // The goals page lists every goal, but a lift's card tracks progress toward one (#1179).
    separate: 'Their goals are stored separately, but the goals page may show progress toward only one of them.',
  },
};

// What the warning says depends on where the rows store: under one stored lift only one row is
// written, while under two both are written, and which one is read depends on the name asked
// for. Each stored lift's first row in `rows` is the one written.
export function collisionMessage(kind: CollisionKind, label: string, rows: readonly CollisionRow[]): string {
  const copy = COPY[kind];
  const byLift = new Map<string, CollisionRow[]>();
  for (const row of rows) byLift.set(row.lift, [...(byLift.get(row.lift) ?? []), row]);
  const onlyOne = (shared: readonly CollisionRow[]) => {
    const [written] = shared;
    return `only the ${copy.stored} in this file is stored (${written?.spelling}, ${written?.value})`;
  };
  const named = `${list(rows.map((row) => row.spelling))} are both ${label}`;
  if (byLift.size === 1) {
    return `${named}, so ${onlyOne(rows)}. To keep another ${kind}, keep its row as a custom lift.`;
  }
  const shared = [...byLift.values()]
    .filter((group) => group.length > 1)
    .map((group) => `Of ${list(group.map((row) => row.spelling))}, ${onlyOne(group)}.`);
  return [`${named}. ${copy.separate}`, ...shared, 'To keep them apart, keep a row as a custom lift.'].join(' ');
}
