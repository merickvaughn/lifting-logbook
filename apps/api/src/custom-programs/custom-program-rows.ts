import type {
  CustomProgramSpecResponseRow,
  GroupTiming,
  CustomProgramSpecRow,
  ImportError,
  LastSetPlan,
  WeekNumber,
  WeekType,
} from '@lifting-logbook/types';
import {
  isLiftProgressionType,
} from '@lifting-logbook/types/values';
import {
  LiftingProgramSpec,
  TimedRow,
  baseSpecMesocycleWeeks,
  groupTimingConflicts,
  keptGroupTiming,
  keptSetReps,
  programSpecNaturalKey,
  readGroupTiming,
  readLastSetPlan,
  singletonGroups,
  storedActivation,
} from '@lifting-logbook/core';
import { Logger } from '@nestjs/common';
import { InvalidRequestError } from '../ports/errors';

/**
 * How a custom program's spec rows are stored and read back, shared by its Prisma and in-memory
 * adapters (#1667), so both store a row the same way.
 */

type ProgressionColumns = { progression: string | null; repsLow: number | null; modifications: string[] };
export type StoredColumns = ProgressionColumns & {
  loadPct: number | null;
  holdsMax: boolean | null;
  group: string | null;
  /** The group's timing (#2064), the same on every row of the group; null for none. */
  groupTiming: GroupTiming | null;
  lastSet: LastSetPlan | null;
  /** True for a row whose sets climb (#1819); null descends. */
  ascending: boolean | null;
  /** Each set's rep target, in the order done (#1819); [] is `reps` on every set. */
  setReps: number[];
  /** What the program's warm-ups are of (#2697): `training_max`, or null for the top set. */
  warmUpBasis: string | null;
};

/** A spec row as stored: every optional field is a column, null when unset. */
export interface StoredSpecRow extends StoredColumns {
  week: number;
  offset: number;
  lift: string;
  increment: number;
  order: number;
  sets: number;
  reps: number;
  amrap: boolean;
  warmUpPct: string;
  wtDecrementPct: number;
  activation: string;
  weekType: string | null;
}

/**
 * A spec row as a read returns it: the database hands `lastSet` back as JSON, which the read
 * mappings take through {@link readStoredLastSet} (#1740), so a value that isn't a whole plan reads
 * as none. A database row also has its own id and its program's, which that warning names.
 */
export type ReadSpecRow = Omit<StoredSpecRow, 'lastSet' | 'groupTiming'> & {
  lastSet: unknown;
  /** The database's text (`cap 15m`), read through {@link readStoredGroupTiming} (#2064). */
  groupTiming: unknown;
  id?: string;
  programId?: string;
};

const logger = new Logger('CustomProgramRows');

/**
 * A stored row's last-set plan read back (#1740): the plan, or null for none. A stored value that
 * isn't null but fails the plan check (a limit tightened since, a renamed field, a hand edit) reads
 * as none too, and the next save of the row would write null over it, so it is logged as a warning
 * naming the program and the row, and nothing else.
 */
export function readStoredLastSet(s: { lastSet: unknown; id?: string; programId?: string }): LastSetPlan | null {
  const plan = readLastSetPlan(s.lastSet);
  if (plan === null && s.lastSet !== null && s.lastSet !== undefined) {
    logger.warn(
      `Stored last-set plan fails the plan check and reads as none (#1740): program ${s.programId ?? 'unknown'}, row ${s.id ?? 'unknown'}`,
    );
  }
  return plan;
}

/**
 * A stored row's group timing read back (#2064): the timing, or null for none. A stored value that
 * isn't null but isn't a timing in bounds (a limit tightened since, a hand edit) reads as none, and
 * is logged as a warning naming the program and the row, as {@link readStoredLastSet} does.
 */
export function readStoredGroupTiming(s: { groupTiming: unknown; id?: string; programId?: string }): GroupTiming | null {
  const timing = readGroupTiming(s.groupTiming);
  if (timing === null && s.groupTiming !== null && s.groupTiming !== undefined) {
    logger.warn(
      `Stored group timing isn't a timing in bounds and reads as none (#2064): program ${s.programId ?? 'unknown'}, row ${s.id ?? 'unknown'}`,
    );
  }
  return timing;
}

/** The natural key of a spec row, `@@unique([programId, week, offset, lift, order])`. */
export const specKey = (s: { week: number; offset: number; lift: string; order: number }): string =>
  `${s.week}|${s.offset}|${s.lift}|${s.order}`;

/**
 * The progression columns as written (#1210). A field the row leaves out keeps the stored
 * row's value, and null clears it, so a client that predates the fields (an older web bundle,
 * during a deploy) can't undo the `amrap_gated` backfill. With no stored row, a field left
 * out is stored as null. A kept `repsLow` the row's new `reps` falls below is cleared, since
 * the bottom of a range can't be above its top; a sent one the DTO has already checked.
 */
export function progressionColumns(s: CustomProgramSpecRow, stored?: ProgressionColumns): ProgressionColumns {
  const keptRepsLow = stored?.repsLow ?? null;
  return {
    progression: s.progression === undefined ? stored?.progression ?? null : s.progression,
    modifications: [...(s.modifications ?? stored?.modifications ?? [])],
    repsLow:
      s.repsLow !== undefined ? s.repsLow : keptRepsLow !== null && keptRepsLow <= s.reps ? keptRepsLow : null,
  };
}

/**
 * The load percentage as written (#1526): like the progression columns, a row that leaves it out
 * keeps the stored row's value and null clears it, so a client that predates the field can't
 * reset every row to the whole max. With no stored row, left out is null.
 */
export function loadPctColumn(s: CustomProgramSpecRow, stored?: StoredColumns): number | null {
  return s.loadPct === undefined ? stored?.loadPct ?? null : s.loadPct;
}

/**
 * Whether the row holds the max (#1527), kept and cleared the way {@link loadPctColumn} is. Stored
 * as true or null, so false and null are one stored meaning, "moves the max".
 */
export function holdsMaxColumn(s: CustomProgramSpecRow, stored?: StoredColumns): true | null {
  const value = s.holdsMax === undefined ? stored?.holdsMax : s.holdsMax;
  return value === true ? true : null;
}

/** The row's group letter (#1739), kept and cleared the way {@link loadPctColumn} is. */
export function groupColumn(s: CustomProgramSpecRow, stored?: StoredColumns): string | null {
  return s.group === undefined ? stored?.group ?? null : s.group;
}

/**
 * The row's group timing (#2064), kept and cleared the way {@link groupColumn} is, but kept only
 * while the row is still in the group it was stored in (core `keptGroupTiming`).
 */
export function groupTimingColumn(s: CustomProgramSpecRow, stored?: StoredColumns): GroupTiming | null {
  return keptGroupTiming(s.groupTiming, stored?.groupTiming, groupColumn(s, stored), stored?.group);
}

/** Whether the row's sets climb (#1819), kept and cleared, and stored, the way {@link holdsMaxColumn} is. */
export function ascendingColumn(s: CustomProgramSpecRow, stored?: StoredColumns): true | null {
  const value = s.ascending === undefined ? stored?.ascending : s.ascending;
  return value === true ? true : null;
}

/**
 * What the row's warm-ups are of (#2697), kept and cleared the way {@link holdsMaxColumn} is.
 * Stored as `training_max` or null, so null and `top_set` are one stored meaning, the top set.
 */
export function warmUpBasisColumn(
  s: CustomProgramSpecRow,
  stored?: StoredColumns,
  programBasis?: string | null,
): 'training_max' | null {
  const value = s.warmUpBasis === undefined ? keptWarmUpBasis(stored, programBasis) : s.warmUpBasis;
  return value === 'training_max' ? 'training_max' : null;
}

/**
 * The program's warm-up basis (#2697): its stored rows' one value, or undefined for a program with
 * none. A row written without a basis keeps it, a new row as much as a stored one, since every row
 * of a program has the same basis ({@link assertOneWarmUpBasis}).
 */
export function programWarmUpBasis(stored: Iterable<BasisRow>): string | null | undefined {
  for (const row of stored) return row.warmUpBasis ?? null;
  return undefined;
}

/** The basis a row written without one keeps: its stored row's, or a new row the program's. */
export function keptWarmUpBasis(stored: BasisRow | undefined, programBasis: string | null | undefined): string | null | undefined {
  return stored ? stored.warmUpBasis : programBasis;
}

/** The row's per-set rep targets (#1819), kept and cleared the way {@link loadPctColumn} is; stored as [] for none. */
export function setRepsColumn(s: CustomProgramSpecRow, stored?: StoredColumns): number[] {
  return s.setReps === undefined ? [...(keptSetReps(stored?.setReps, s.sets) ?? [])] : [...(s.setReps ?? [])];
}

/**
 * The row's last-set plan (#1740), kept and cleared the way {@link loadPctColumn} is. A sent plan,
 * which the DTO has checked, is stored as `checkLastSetPlan` builds it: its own fields only.
 */
export function lastSetColumn(s: CustomProgramSpecRow, stored?: StoredColumns): LastSetPlan | null {
  return s.lastSet === undefined ? stored?.lastSet ?? null : readLastSetPlan(s.lastSet);
}

/**
 * A group with one row on its day is refused (#1739): a group needs two or more, and the spec
 * import refuses the same. So is a timing on a row in no group, and a group whose rows give
 * different timings (#2064). `rows` are the rows as stored, so a group an update keeps counts.
 */
export function assertGroupsHaveMembers(rows: ReadonlyArray<TimedRow>): void {
  const [lone] = singletonGroups(rows);
  if (lone) throw new InvalidRequestError(lone.message);
  const [conflict] = groupTimingConflicts(rows);
  if (conflict) throw new InvalidRequestError(conflict.message);
}

/** A program row as the warm-up basis check reads it (#2697). */
type BasisRow = { warmUpBasis?: string | null | undefined };

/**
 * A program whose rows give different warm-up bases is refused (#2697): what warm-ups are of is one
 * setting per program. `rows` are the rows as stored, as for {@link assertGroupsHaveMembers}.
 */
export function assertOneWarmUpBasis(rows: ReadonlyArray<BasisRow>): void {
  if (warmUpBasesDiffer(rows)) throw new InvalidRequestError(WARM_UP_BASIS_MISMATCH);
}

const WARM_UP_BASIS_MISMATCH =
  "Warm-up percentages must be of the same thing on every row of a program: the top set or the training max";

/** Whether any row's warm-up basis differs from another's (#2697); unset is the top set. */
function warmUpBasesDiffer(rows: ReadonlyArray<BasisRow>): boolean {
  return new Set(rows.map((r) => (r.warmUpBasis === 'training_max' ? 'training_max' : 'top_set'))).size > 1;
}

/** A program row as the whole-program checks read it: its group, timing and warm-up basis. */
type ImportCheckRow = TimedRow & BasisRow;

/**
 * A program's rows after a spec import, for {@link assertGroupsHaveMembers} (#1739) and
 * {@link assertOneWarmUpBasis} (#2697): the stored
 * rows, each with the first imported row of its key over it, as the import's dedupe keeps the
 * first. An imported row from a file with no `Group` column keeps its stored group, as the import
 * stores it. A file checks its own groups, but only the program's rows show a stored group the
 * file leaves with one row.
 */
export function rowsAfterImport(
  existingByKey: ReadonlyMap<string, ImportCheckRow>,
  rows: ReadonlyArray<LiftingProgramSpec>,
): ImportCheckRow[] {
  return [...rowsAfterImportByKey(existingByKey, rows).values()];
}

/** {@link rowsAfterImport}, each by its natural key. */
function rowsAfterImportByKey(
  existingByKey: ReadonlyMap<string, ImportCheckRow>,
  rows: ReadonlyArray<LiftingProgramSpec>,
): Map<string, ImportCheckRow> {
  const after = new Map(existingByKey);
  const imported = new Set<string>();
  const programBasis = programWarmUpBasis(existingByKey.values());
  for (const r of rows) {
    const key = programSpecNaturalKey(r);
    if (imported.has(key)) continue;
    imported.add(key);
    const stored = existingByKey.get(key);
    const group = r.group === undefined ? stored?.group : r.group;
    // And its timing (#2064), kept from the stored row, with no `Group Timing` column, while it
    // is still in its stored group.
    after.set(key, {
      week: r.week,
      offset: r.offset,
      group,
      groupTiming: keptGroupTiming(r.groupTiming, stored?.groupTiming, group, stored?.group),
      // And its warm-up basis (#2697), kept with no `Warm-Up Of` column: the stored row's, or for
      // a new row the program's.
      warmUpBasis: r.warmUpBasis === undefined ? keptWarmUpBasis(stored, programBasis) : r.warmUpBasis,
    });
  }
  return after;
}

/**
 * The import errors for the groups a spec import would leave with one row, against the program's
 * stored rows (#1739), so the preview and dry run report what `saveProgramSpec` refuses at commit.
 * In the form the validator's `group-too-small` takes. Each names the file's row with the lone
 * letter on that day, or its first row on that day when the lone row is a stored one the file
 * left behind; the message names the day, as a stored row has no row in the file.
 *
 * And the group timings the import would leave on a row in no group or disagreeing within a group
 * (#2064), as `group-timing-no-group` and `group-timing-mismatch`, each against the file's row it
 * names, or the file's first row on that day when the row is a stored one.
 */
export function storedGroupErrors(
  stored: ReadonlyArray<LiftingProgramSpec>,
  rows: ReadonlyArray<LiftingProgramSpec>,
): ImportError[] {
  const existingByKey = new Map(stored.map((r) => [programSpecNaturalKey(r), r]));
  const afterByKey = rowsAfterImportByKey(existingByKey, rows);
  const keys = [...afterByKey.keys()];
  const after = [...afterByKey.values()];
  const onDay = (week: number, offset: number) => (r: LiftingProgramSpec) => r.week === week && r.offset === offset;
  const groupErrors = singletonGroups(after).map(({ week, offset, group, message }): ImportError => {
    const lone = rows.findIndex((r) => onDay(week, offset)(r) && r.group === group);
    const index = lone >= 0 ? lone : rows.findIndex(onDay(week, offset));
    return { row: Math.max(index, 0) + 1, field: 'group', code: 'group-too-small', message };
  });
  const timingErrors = groupTimingConflicts(after).map(({ index, code, message }): ImportError => {
    const { week, offset } = after[index] ?? { week: 0, offset: 0 };
    const inFile = rows.findIndex((r) => programSpecNaturalKey(r) === keys[index]);
    const at = inFile >= 0 ? inFile : rows.findIndex(onDay(week, offset));
    return { row: Math.max(at, 0) + 1, field: 'groupTiming', code, message };
  });
  // A warm-up basis the import would leave disagreeing with the program's other rows (#2697),
  // against the file's first row: the file itself agrees, or the validator refused it.
  const basisErrors: ImportError[] = warmUpBasesDiffer(after)
    ? [{ row: 1, field: 'warmUpBasis', code: 'warm-up-of-mismatch', message: WARM_UP_BASIS_MISMATCH }]
    : [];
  return [...groupErrors, ...timingErrors, ...basisErrors];
}

/**
 * A set length shorter than the block would be ignored (the block always runs whole), so it is
 * refused rather than stored and silently overridden (#1552).
 */
export function assertLengthCoversBlock(lengthWeeks: number | null, specs: ReadonlyArray<{ week: number }>): void {
  const block = baseSpecMesocycleWeeks(specs);
  if (lengthWeeks !== null && lengthWeeks < block) {
    throw new InvalidRequestError(
      `Macrocycle length ${lengthWeeks} is shorter than the program's ${block}-week block.`,
    );
  }
}

/** A spec row's stored columns, keeping `stored`'s values for the fields the row leaves out. */
export function storedRow(s: CustomProgramSpecRow, stored?: StoredColumns, programBasis?: string | null): StoredSpecRow {
  return {
    week: s.week,
    offset: s.offset,
    lift: s.lift,
    increment: s.increment,
    order: s.order,
    sets: s.sets,
    reps: s.reps,
    amrap: s.amrap,
    warmUpPct: s.warmUpPct,
    wtDecrementPct: s.wtDecrementPct,
    // A movement name or nothing (#973): a placeholder or an old classification is stored as ''.
    activation: storedActivation(s.activation),
    weekType: s.weekType ?? null,
    loadPct: loadPctColumn(s, stored),
    holdsMax: holdsMaxColumn(s, stored),
    group: groupColumn(s, stored),
    groupTiming: groupTimingColumn(s, stored),
    lastSet: lastSetColumn(s, stored),
    ascending: ascendingColumn(s, stored),
    setReps: setRepsColumn(s, stored),
    warmUpBasis: warmUpBasisColumn(s, stored, programBasis),
    ...progressionColumns(s, stored),
  };
}

/** A stored row as the workout code reads it, through `ILiftingProgramSpecRepository`. */
export function toLiftingSpec(s: ReadSpecRow): LiftingProgramSpec {
  const lastSet = readStoredLastSet(s);
  const groupTiming = readStoredGroupTiming(s);
  return {
    week: s.week as WeekNumber,
    offset: s.offset,
    lift: s.lift,
    increment: s.increment,
    order: s.order,
    sets: s.sets,
    reps: s.reps,
    amrap: s.amrap,
    warmUpPct: s.warmUpPct,
    wtDecrementPct: s.wtDecrementPct,
    activation: s.activation,
    ...(s.weekType !== null && { weekType: s.weekType as WeekType }),
    ...(isLiftProgressionType(s.progression) && { progression: s.progression }),
    ...(s.repsLow !== null && { repsLow: s.repsLow }),
    ...(s.loadPct !== null && { loadPct: s.loadPct }),
    ...(s.holdsMax === true && { holdsMax: true }),
    ...(s.group !== null && { group: s.group }),
    ...(groupTiming && { groupTiming }),
    ...(lastSet && { lastSet }),
    ...(s.modifications.length > 0 && { modifications: [...s.modifications] }),
    ...(s.ascending === true && { ascending: true }),
    ...(s.setReps.length > 0 && { setReps: [...s.setReps] }),
    ...(s.warmUpBasis === 'training_max' && { warmUpBasis: 'training_max' as const }),
  };
}

/** A stored row as the API returns it: a legacy `weekType` reads back as stored (#1685). */
export function toSpecRow(s: ReadSpecRow): CustomProgramSpecResponseRow {
  const lastSet = readStoredLastSet(s);
  const groupTiming = readStoredGroupTiming(s);
  return {
    week: s.week,
    offset: s.offset,
    lift: s.lift,
    increment: s.increment,
    order: s.order,
    sets: s.sets,
    reps: s.reps,
    amrap: s.amrap,
    warmUpPct: s.warmUpPct,
    wtDecrementPct: s.wtDecrementPct,
    activation: s.activation,
    ...(s.weekType !== null && { weekType: s.weekType }),
    ...(isLiftProgressionType(s.progression) && { progression: s.progression }),
    ...(s.repsLow !== null && { repsLow: s.repsLow }),
    ...(s.loadPct !== null && { loadPct: s.loadPct }),
    ...(s.holdsMax === true && { holdsMax: true }),
    ...(s.group !== null && { group: s.group }),
    ...(groupTiming && { groupTiming }),
    ...(lastSet && { lastSet }),
    ...(s.modifications.length > 0 && { modifications: [...s.modifications] }),
    ...(s.ascending === true && { ascending: true }),
    ...(s.setReps.length > 0 && { setReps: [...s.setReps] }),
    ...(s.warmUpBasis === 'training_max' && { warmUpBasis: 'training_max' as const }),
  };
}
