import type { ComplexInterval, EquipmentItem, GroupTiming } from '@lifting-logbook/types';
import { EQUIPMENT_ITEMS, NON_CYCLE_PROGRAM } from '@lifting-logbook/types/values';
import { LAST_SET_FIELDS, LAST_SET_HEADERS } from '../../constants/schema';
import { formatGroupTiming, parseGroupTiming } from '../../services/sets/groupTiming';
import { formatWarmUp, formatWarmUpBasis, parseWarmUp } from '../../services/sets/warmUp';
import { lastSetCells, readLastSetPlan } from '../../services/sets/lastSetPlan';
import { formatStages, styleLabel } from '../../services/sets/setStages';
import { withSetStructure } from '../import/liftRecordNaturalKey';
import {
  COMPLEX_HEADER_MAP,
  CUSTOM_LIFT_HEADER_MAP,
  DAY_GROUP_HEADER_MAP,
  EQUIPMENT_HEADER_MAP,
  LIFT_RECORD_HEADER_MAP,
  SAVED_GROUP_HEADER_MAP,
  TRAINING_MAX_HEADER_MAP,
} from '../../constants';
import { SpreadsheetCell } from '../../models';
import { serializeCsvText } from '../parser/serializeCsvText';

/**
 * The CSV shapes the importer reads back, for Download My Data (#947) and the filtered export
 * (#1181). These take stored rows, so their strings are plain `string` rather than the narrower
 * model types.
 */

export interface LiftRecordExportRow {
  program: string;
  macrocycleNum: number;
  workoutNum: number;
  date: Date;
  lift: string;
  occurrence: number;
  setNum: number;
  weight: number;
  reps: number;
  notes: string;
  modifications: readonly string[];
  /** What each modification carried on the set, by id (#2156); absent is none. */
  modificationAmounts?: Readonly<Record<string, number>>;
  /**
   * Its macrocycle's status, where the lifter chose it (#1308). Absent or null writes an empty
   * `Status` cell, as for an inferred status or a non-cycle workout.
   */
  status?: string | null;
  /** The complex the set was done in, and its round; absent or null for an ordinary set (#1494). */
  complex?: string | null;
  complexRound?: number | null;
  /** A set that never moves a training max (#1578); absent or false writes an empty cell. */
  holdsMax?: boolean | null;
  /**
   * The body weight the logger subtracted to store `weight` as the added load (#1613, #1643).
   * Absent or null, for a set whose `weight` is the whole load, writes an empty cell.
   */
  loggedBodyWeight?: number | null;
  /** The set's group label (#1738); absent or null writes an empty cell. */
  setGroup?: string | null;
  /**
   * The set's style and stages past the first (#1738), written only together. Typed as the
   * database row holds them, a text column and a JSON one, and read through `withSetStructure`.
   */
  setStyle?: string | null;
  stages?: unknown;
}

export interface TrainingMaxExportRow {
  dateUpdated: Date;
  lift: string;
  weight: number;
}

export interface StrengthGoalExportRow {
  lift: string;
  goalType: string;
  target?: number | null;
  ratio?: number | null;
  unit: string;
}

export interface ProgramSpecExportRow {
  week: number;
  offset: number;
  lift: string;
  increment: number;
  order: number;
  sets: number;
  reps: number;
  amrap: string | boolean;
  warmUpPct: string;
  wtDecrementPct: number;
  activation: string;
  weekType?: string | null;
  loadPct?: number | null;
  holdsMax?: boolean | null;
  group?: string | null;
  /**
   * The row's group timing (#2064): the database's text (`cap 15m`) or a timing, null for none.
   * Text that doesn't read as a timing exports as none.
   */
  groupTiming?: GroupTiming | string | null;
  ascending?: boolean | null;
  setReps?: readonly number[] | null;
  /** What the row's warm-ups are of (#2697): `training_max`, or anything else for the top set. */
  warmUpBasis?: string | null;
  /**
   * The row's last-set plan (#1740) as stored: a plan, or null for none. The database hands it
   * back as JSON, so it is read through `readLastSetPlan`, and anything else exports as no plan.
   */
  lastSet?: unknown;
  /** The modification ids the row starts with on (#1155); absent or empty is none. */
  modifications?: readonly string[];
}

/**
 * The column only this app's lift-record export writes. Import reads a file that has it as an
 * export (the classifier's `exportToken`, `isLiftRecordExport`), so they all key on this name.
 */
export const LIFT_RECORD_EXPORT_TOKEN = 'Occurrence';

/** The complex a set was done in, and its round (#1494). Import reads both from any file. */
export const LIFT_RECORD_COMPLEX_HEADER = 'Complex';
export const LIFT_RECORD_ROUND_HEADER = 'Round';
/** A set that never moves a training max (#1578), named as the program spec's column is (#1527). */
export const LIFT_RECORD_HOLDS_MAX_HEADER = 'Holds Max?';
/**
 * The body weight a set's `Weight` leaves out (#1643). With a number, `Weight` is the added load
 * and the set's total load is the two summed; blank, `Weight` is the whole load.
 */
export const LIFT_RECORD_LOGGED_BODY_WEIGHT_HEADER = 'Logged Body Weight';
/** A set's group label, and its stages past the first (#1738). Import reads them from any file. */
export const LIFT_RECORD_GROUP_HEADER = 'Group';
export const LIFT_RECORD_SET_STYLE_HEADER = 'Set Style';
export const LIFT_RECORD_STAGES_HEADER = 'Stages';
/**
 * The amount each modification carried on a set (#2156), as `id:amount` pairs joined by
 * `;` (the same separator as `Modifications`). Import reads it from any file.
 */
export const LIFT_RECORD_MODIFICATION_AMOUNTS_HEADER = 'Modification Amounts';

/**
 * Decision 22 of docs/proposals/2026-11-06-import-macrocycle-assignment.md: the lift-record
 * headers plus the optional columns `Complex` and `Round` (#1494), `Holds Max?` (#1578),
 * `Logged Body Weight` (#1643), and `Group`, `Set Style` and `Stages` (#1738). A file with
 * `Occurrence` is treated as an export, so `Occurrence` is always written, 0 included.
 */
export const LIFT_RECORD_EXPORT_HEADERS: readonly string[] = [
  ...Object.keys(LIFT_RECORD_HEADER_MAP),
  LIFT_RECORD_EXPORT_TOKEN,
  'Modifications',
  'Status',
  LIFT_RECORD_COMPLEX_HEADER,
  LIFT_RECORD_ROUND_HEADER,
  LIFT_RECORD_HOLDS_MAX_HEADER,
  LIFT_RECORD_LOGGED_BODY_WEIGHT_HEADER,
  LIFT_RECORD_GROUP_HEADER,
  LIFT_RECORD_SET_STYLE_HEADER,
  LIFT_RECORD_STAGES_HEADER,
  LIFT_RECORD_MODIFICATION_AMOUNTS_HEADER,
];

/** Joins a set's modification ids in the `Modifications` column. Ids are uuids, so never contain it. */
export const LIFT_RECORD_MODIFICATION_SEPARATOR = ';';

/**
 * A formula character, after any apostrophes. Text of this shape gets one more apostrophe on export
 * and loses one on import, so the two are exact inverses: `=x` exports as `'=x`, and a note that
 * really starts `'=x` exports as `''=x`.
 */
const FORMULA_TRIGGER = /^'*[=+\-@\t\r\n]/;

/**
 * A leading apostrophe on text a spreadsheet would run as a formula (decision 22). Only for free
 * text: a negative weight is a number and stays as it is.
 */
export function escapeCsvFormula(text: string): string {
  return FORMULA_TRIGGER.test(text) ? `'${text}` : text;
}

/**
 * Reverses {@link escapeCsvFormula} for the importer (decision 22): drops a leading apostrophe
 * only when apostrophes and then a formula character follow it, so text that really starts with
 * one, like `'tis`, stays as written.
 */
export function unescapeCsvFormula(text: string): string {
  return text.startsWith("'") && FORMULA_TRIGGER.test(text.slice(1)) ? text.slice(1) : text;
}

/** A set's `Set Style` and `Stages` cells (#1738): both empty unless it has a style and stages. */
/** `id:amount` pairs for the `Modification Amounts` cell; blank for none. */
function formatModificationAmounts(amounts: Readonly<Record<string, number>> | undefined): string {
  return Object.entries(amounts ?? {})
    .map(([id, amount]) => `${id}:${amount}`)
    .join(LIFT_RECORD_MODIFICATION_SEPARATOR);
}

function stageCells(r: LiftRecordExportRow): [string, string] {
  const { setStyle, stages } = withSetStructure(undefined, r.setStyle, r.stages);
  return setStyle && stages ? [styleLabel(setStyle), formatStages(stages)] : ['', ''];
}

/**
 * `Status` holds each set's macrocycle status where the lifter chose it (#1308). Import reads it as
 * chosen (decision 22), so a round trip keeps it. An inferred status or a non-cycle workout's is
 * empty, and the rules suggest it again on import.
 */
export function serializeLiftRecords(records: readonly LiftRecordExportRow[]): string {
  return serializeCsvText([
    LIFT_RECORD_EXPORT_HEADERS,
    ...records.map((r) => [
      escapeCsvFormula(r.program),
      r.macrocycleNum,
      r.workoutNum,
      r.date,
      escapeCsvFormula(r.lift),
      r.setNum,
      r.weight,
      r.reps,
      escapeCsvFormula(r.notes),
      r.occurrence,
      r.modifications.join(LIFT_RECORD_MODIFICATION_SEPARATOR),
      r.status ?? '',
      escapeCsvFormula(r.complex ?? ''),
      r.complex ? (r.complexRound ?? '') : '',
      r.holdsMax === true ? true : '',
      r.loggedBodyWeight ?? '',
      escapeCsvFormula(r.setGroup ?? ''),
      ...stageCells(r),
      formatModificationAmounts(r.modificationAmounts),
    ]),
  ]);
}

/**
 * A sets download's file name, dated `day` (`YYYY-MM-DD`). A download in parts names its part.
 * The API sends it in `Content-Disposition` and the web app saves under it (#1308, #1310).
 */
export function liftRecordExportFileName(day: string, part: number, parts: number): string {
  return `lift-records-${day}${parts > 1 ? `-part-${part}-of-${parts}` : ''}.csv`;
}

/**
 * Splits records into parts of at most `maxRows`, oldest macrocycle first, so each part can be
 * uploaded in turn. Parts are cut between macrocycles. One macrocycle over the limit can't stay
 * whole, so it's cut in date order: its rows still carry their macrocycle number. Non-cycle
 * workouts have no macrocycle boundaries, so they're cut between workouts. Rows keep their input
 * order within a workout.
 */
export function splitLiftRecordsForImport<T extends LiftRecordExportRow>(
  records: readonly T[],
  maxRows: number,
): T[][] {
  // Oldest first, so a Map keeps macrocycles in order of their first row.
  const oldestFirst = [...records].sort(
    (a, b) =>
      a.date.getTime() - b.date.getTime() ||
      a.program.localeCompare(b.program) ||
      a.macrocycleNum - b.macrocycleNum ||
      a.workoutNum - b.workoutNum,
  );
  const groups = new Map<string, T[]>();
  for (const record of oldestFirst) {
    const key = JSON.stringify(
      record.program === NON_CYCLE_PROGRAM
        ? [record.program, record.macrocycleNum, record.workoutNum]
        : [record.program, record.macrocycleNum],
    );
    const rows = groups.get(key);
    if (rows) rows.push(record);
    else groups.set(key, [record]);
  }

  const parts: T[][] = [];
  let current: T[] = [];
  for (const rows of groups.values()) {
    if (current.length > 0 && current.length + rows.length > maxRows) {
      parts.push(current);
      current = [];
    }
    let start = 0;
    for (; rows.length - start > maxRows; start += maxRows) {
      parts.push(rows.slice(start, start + maxRows));
    }
    current.push(...rows.slice(start));
  }
  if (current.length > 0) parts.push(current);
  return parts;
}

export function serializeTrainingMaxes(maxes: readonly TrainingMaxExportRow[]): string {
  return serializeCsvText([
    Object.keys(TRAINING_MAX_HEADER_MAP),
    ...maxes.map((m) => [m.dateUpdated, escapeCsvFormula(m.lift), m.weight]),
  ]);
}

const STRENGTH_GOAL_HEADERS = ['Lift', 'Current TM', 'Intermediate', 'Advanced', 'Elite', 'Ratio', 'Unit'];

/**
 * The tier ladder `parseStrengthGoals` reads, which the classifier needs to recognize the file.
 * A stored goal has one value, so an absolute goal fills the first tier with `Current TM` empty,
 * which the parser takes as the goal. `Ratio` and `Unit` carry what the ladder can't: relative
 * goals, the default in the app, and goals in kg.
 */
export function serializeStrengthGoals(goals: readonly StrengthGoalExportRow[], today: Date): string {
  const row = (first: string, ...rest: SpreadsheetCell[]): SpreadsheetCell[] => [
    first,
    ...rest,
    ...Array<SpreadsheetCell>(STRENGTH_GOAL_HEADERS.length - 1 - rest.length).fill(''),
  ];
  return serializeCsvText([
    row("Today's Date", today),
    STRENGTH_GOAL_HEADERS,
    ...goals.map((g) =>
      // Older rows are `relative` with a target and no ratio, so this follows the value they hold.
      g.goalType === 'relative' && g.ratio != null
        ? row(escapeCsvFormula(g.lift), '', '', '', '', g.ratio, g.unit)
        : row(escapeCsvFormula(g.lift), '', g.target ?? null, '', '', '', g.unit),
    ),
    row('Goal Date', 'N/A'),
  ]);
}

/**
 * A row's group timing as its `Group Timing` cell (#2064): a timing, or the database's text read
 * back, in the form the parser reads. Anything that isn't a timing is a blank cell, an untimed
 * group, as a stored last-set plan that fails its check exports as none.
 */
function groupTimingCell(value: ProgramSpecExportRow['groupTiming']): string {
  if (value == null) return '';
  if (typeof value !== 'string') return formatGroupTiming(value);
  const read = parseGroupTiming(value);
  return 'timing' in read ? formatGroupTiming(read.timing) : '';
}

/** A row's warm-up as its `Warm-Up %` cell (#2697): the readable form, or the stored text the parser refuses. */
function exportedWarmUp(text: string): string {
  const read = parseWarmUp(text);
  return 'warmUp' in read ? formatWarmUp(read.warmUp) : text;
}

/**
 * The export's columns: each header paired with the value it carries, so the two cannot drift
 * apart. They were a derived header list over a hand-written positional value row, and adding
 * `Weight %` to `LIFTING_PROGRAM_SPEC_HEADER_MAP` for the column mapper (#1401) promptly gave
 * every export a 13th header with 12 values — `Invalid Record Length` on re-import.
 *
 * These are the parser's header names, but deliberately not derived from its map: the map says
 * what a *sheet may contain*, which is a wider set than what this export writes. `Weight %` is
 * the case in point — a sheet may state its drop as a per-set list, while the export always
 * writes a single `WT Decrement %`.
 */
const PROGRAM_SPEC_COLUMNS: readonly (readonly [
  string,
  (r: ProgramSpecExportRow) => SpreadsheetCell,
])[] = [
  ['Week', (r) => r.week],
  ['Offset', (r) => r.offset],
  ['Lift', (r) => escapeCsvFormula(r.lift)],
  ['Increment', (r) => r.increment],
  ['Order', (r) => r.order],
  ['Sets', (r) => r.sets],
  ['Reps', (r) => r.reps],
  ['AMRAP?', (r) => r.amrap === true || r.amrap === 'TRUE'],
  // The row's warm-up as it plans (#2697): a ramp name or `40x5, 50x4, 60x3`, blank for none, so a
  // row stored as fractions before #2697 exports readably. Stored text the parser refuses is
  // written as stored, so the import names the text the lifter wrote instead of a rewrite of it.
  ['Warm-Up %', (r) => escapeCsvFormula(exportedWarmUp(r.warmUpPct))],
  ['WT Decrement %', (r) => r.wtDecrementPct],
  ['Activation', (r) => escapeCsvFormula(r.activation)],
  ['Week Type', (r) => escapeCsvFormula(r.weekType ?? '')],
  // Blank for a row that plans from the whole max (#1526); a fraction, as the other percents.
  ['Load %', (r) => r.loadPct ?? ''],
  // TRUE for a row that doesn't move the lift's max (#1527), blank for one that does.
  ['Holds Max?', (r) => (r.holdsMax === true ? true : '')],
  // The row's group letter on its day (#1739), blank for a row in no group.
  ['Group', (r) => r.group ?? ''],
  // The row's group timing (#2064), `cap 15m` or `every 60s x10`; blank for an untimed group.
  ['Group Timing', (r) => groupTimingCell(r.groupTiming)],
  // The modification ids the row starts with on (#1155, #1539), joined as a set's are; blank for none.
  ['Modifications', (r) => (r.modifications ?? []).join(LIFT_RECORD_MODIFICATION_SEPARATOR)],
  // TRUE for a row whose sets climb (#1819), blank for one that descends.
  ['Ascending?', (r) => (r.ascending === true ? true : '')],
  // Each set's rep target, in the order done (#1819); blank for `Reps` on every set.
  ['Set Reps', (r) => (r.setReps && r.setReps.length > 0 ? r.setReps.join(',') : '')],
  // What the program's warm-up percentages are of (#2697), `top set` or `training max`, on every row.
  ['Warm-Up Of', (r) => formatWarmUpBasis(r.warmUpBasis === 'training_max' ? 'training_max' : 'top_set')],
];

/**
 * The program spec as CSV: {@link PROGRAM_SPEC_COLUMNS}, then the row's last-set plan (#1740) in
 * its six columns, all blank for a row with none. A row's plan is read and checked once, for all six.
 */
export function serializeProgramSpec(rows: readonly ProgramSpecExportRow[]): string {
  return serializeCsvText([
    [...PROGRAM_SPEC_COLUMNS.map(([header]) => header), ...LAST_SET_FIELDS.map((field) => LAST_SET_HEADERS[field])],
    ...rows.map((r) => {
      const lastSet = lastSetCells(readLastSetPlan(r.lastSet));
      return [...PROGRAM_SPEC_COLUMNS.map(([, value]) => value(r)), ...LAST_SET_FIELDS.map((field) => lastSet[field])];
    }),
  ]);
}

/**
 * A barbell complex as `complexes.csv` writes it: its name, its components with lifts by name, and
 * its interval timing (#1556) and own training max (#1571), `null` for none.
 */
export interface ComplexExportRow {
  name: string;
  components: readonly { lift: string; reps: number }[];
  interval: ComplexInterval | null;
  trainingMax: number | null;
}

/**
 * `complexes.csv` (#1514): one row per component, in order, which the `complexes` import reads
 * back (`parseComplexes`). A custom lift is written by name, as every other file writes one. The
 * timing and max are the complex's, so each of its rows repeats them, blank when it has none.
 */
export function serializeComplexes(complexes: readonly ComplexExportRow[]): string {
  return serializeCsvText([
    Object.keys(COMPLEX_HEADER_MAP),
    ...complexes.flatMap((c) =>
      c.components.map((component, i) => [
        escapeCsvFormula(c.name),
        i + 1,
        escapeCsvFormula(component.lift),
        component.reps,
        c.interval?.workSeconds ?? '',
        c.interval?.restSeconds ?? '',
        c.interval?.rounds ?? '',
        c.trainingMax ?? '',
      ]),
    ),
  ]);
}

/** A saved superset or circuit as `groups.csv` writes it (#1742): its name and its lifts by name. */
export interface SavedGroupExportRow {
  name: string;
  lifts: readonly string[];
}

/**
 * `groups.csv` (#1742): one row per lift of each saved group, in order, which the `groups` import
 * reads back (`parseSavedGroups`). A custom lift is written by name, as `complexes.csv` writes one.
 */
export function serializeSavedGroups(groups: readonly SavedGroupExportRow[]): string {
  return serializeCsvText([
    Object.keys(SAVED_GROUP_HEADER_MAP),
    ...groups.flatMap((g) => g.lifts.map((lift, i) => [escapeCsvFormula(g.name), i + 1, escapeCsvFormula(lift)])),
  ]);
}

/** A program-day group as `day-groups.csv` writes it (#1845): its day and its members, lifts by name. */
export interface DayGroupExportRow {
  offset: number;
  /** `occurrence` 0-based, as stored: 0 or absent for the day's first row of the lift. */
  lifts: readonly { lift: string; occurrence?: number }[];
}

/**
 * `day-groups.csv` (#1845): one row per program-day group, its `Day Offset`, then each member's
 * lift and its 1-based `Occurrence`, which the `day-groups` import reads back (`parseDayGroups`).
 * There are as many `Lift N` columns as the largest group has members, at least two.
 */
export function serializeDayGroups(groups: readonly DayGroupExportRow[]): string {
  const width = Math.max(2, ...groups.map((g) => g.lifts.length));
  const headers = Object.keys(DAY_GROUP_HEADER_MAP).slice(0, 1 + 2 * width);
  return serializeCsvText([
    headers,
    ...groups.map((g) => [
      g.offset,
      ...Array.from({ length: width }, (_, i) => {
        const member = g.lifts[i];
        return member === undefined ? ['', ''] : [escapeCsvFormula(member.lift), (member.occurrence ?? 0) + 1];
      }).flat(),
    ]),
  ]);
}

/**
 * `equipment.csv` (#2287): one row per checklist item, by its label, saying Yes or No, which the
 * `equipment` import reads back (`parseEquipment`). Every item has a row, so a saved list with
 * nothing on it still reads back as one.
 */
export function serializeEquipment(owned: readonly EquipmentItem[]): string {
  return serializeCsvText([
    Object.keys(EQUIPMENT_HEADER_MAP),
    ...EQUIPMENT_ITEMS.map(({ id, label }) => [label, owned.includes(id) ? 'Yes' : 'No']),
  ]);
}

/** A custom lift as `custom-lifts.csv` writes it (#1531). */
export interface CustomLiftExportRow {
  name: string;
  classification: string;
  patterns: readonly string[];
  jointActions: readonly string[];
  complexity: string;
  isBodyweightComponent: boolean;
}

/**
 * `custom-lifts.csv` (#1531): one row per custom lift, which the `custom-lifts` import reads back
 * (`parseCustomLifts`). Every other file names a custom lift, so this one is imported first.
 */
export function serializeCustomLifts(lifts: readonly CustomLiftExportRow[]): string {
  return serializeCsvText([
    Object.keys(CUSTOM_LIFT_HEADER_MAP),
    ...lifts.map((l) => [
      escapeCsvFormula(l.name),
      l.classification,
      l.patterns.join('; '),
      l.jointActions.join('; '),
      l.complexity,
      l.isBodyweightComponent ? 'TRUE' : 'FALSE',
    ]),
  ]);
}
