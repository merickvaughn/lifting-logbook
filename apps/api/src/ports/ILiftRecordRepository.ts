import { LiftRecord, LoggedSetGroup, NotedSet, SetSlot, liftIdFor } from '@lifting-logbook/core';
import type { SetStage, SetStyle } from '@lifting-logbook/types';
import { RequestConflictError } from './errors';

/**
 * The refusal {@link ILiftRecordRepository.moveWorkoutSets} throws when two of a workout's sets,
 * logged on different dates, would become one set on the new date (#1997).
 */
export function workoutSetsCollideError(cause?: unknown): RequestConflictError {
  return new RequestConflictError(
    'This workout has the same set logged on two dates, so its sets can’t all move to one date. Delete one of them in History, then change the date.',
    { code: 'workout-sets-collide', cause },
  );
}

/** Whether moving `sets`, one workout's, to one date would put two of them on the same key (#1997). */
export function workoutSetsCollide(sets: Iterable<Pick<LiftRecord, 'lift' | 'occurrence' | 'setNum'>>): boolean {
  const seen = new Set<string>();
  for (const { lift, occurrence, setNum } of sets) {
    const key = [lift, occurrence ?? 0, setNum].join('\0');
    if (seen.has(key)) return true;
    seen.add(key);
  }
  return false;
}

/**
 * What a lift record's update can change. An omitted field is left as it is. `null` clears a set's
 * group, and `null` for both `setStyle` and `stages` makes it a set of one stage (#1738).
 */
export type LiftRecordUpdates = Partial<Pick<LiftRecord, 'weight' | 'reps' | 'notes' | 'modifications' | 'holdsMax'>> & {
  /** Replaces the set's amounts. Replacing `modifications` drops the amounts of any it removes (#2156). */
  modificationAmounts?: Record<string, number>;
  setGroup?: string | null;
  setStyle?: SetStyle | null;
  stages?: SetStage[] | null;
};

/**
 * Each lift's latest session among `sets`, keyed by `liftIdFor`: the `workoutNum` of the latest
 * date, the higher number on a tie. What {@link ILiftRecordRepository.getLastSessions} picks by.
 */
export function latestWorkoutByLift(sets: Iterable<{ lift: string; workoutNum: number; date: Date }>): Map<string, number> {
  const latest = new Map<string, { workoutNum: number; date: Date }>();
  for (const { lift, workoutNum, date } of sets) {
    const id = liftIdFor(lift);
    const current = latest.get(id);
    const later = !current || date > current.date || (date.getTime() === current.date.getTime() && workoutNum > current.workoutNum);
    if (later) latest.set(id, { workoutNum, date });
  }
  return new Map([...latest].map(([id, { workoutNum }]) => [id, workoutNum]));
}

/** `sets` keyed by `liftIdFor`, each lift's in set order: the shape `getLastSessions` returns. */
export function setsByLift(sets: Iterable<LiftRecord>): Map<string, LiftRecord[]> {
  const byLift = new Map<string, LiftRecord[]>();
  for (const set of sets) {
    const id = liftIdFor(set.lift);
    const lift = byLift.get(id);
    if (lift) lift.push(set);
    else byLift.set(id, [set]);
  }
  for (const lift of byLift.values()) lift.sort((a, b) => a.setNum - b.setNum);
  return byLift;
}

/** The workout {@link ILiftRecordRepository.getLastSessions} reads the lifts' last sessions before. */
export interface LastSessionsBefore {
  workoutNum: number;
  /** The workout's date, its override's when rescheduled: sessions dated after it don't count. */
  through: Date;
}

export interface DateRange {
  first: Date;
  last: Date;
}

/** Each macrocycle number's first and last date among `rows`. */
export function dateRangesByMacrocycle(rows: Iterable<{ macrocycleNum: number; date: Date }>): Map<number, DateRange> {
  const ranges = new Map<number, DateRange>();
  for (const { macrocycleNum, date } of rows) {
    const range = ranges.get(macrocycleNum);
    if (!range) ranges.set(macrocycleNum, { first: date, last: date });
    else {
      if (date < range.first) range.first = date;
      if (date > range.last) range.last = date;
    }
  }
  return ranges;
}

/**
 * How many records one stored lift occurrence of one workout holds, in or out of a complex: one per
 * workout, lift, occurrence and `inComplex` ({@link ILiftRecordRepository.getLoggedSetCounts}).
 */
export interface LoggedSetCount extends LoggedSetGroup {
  workoutNum: number;
  /** The earliest day one of these records was logged on. */
  firstDate: Date;
}

export interface ILiftRecordRepository {
  /** The macrocycle's records, or only workout `workoutNum`'s when it's given. */
  getLiftRecords(program: string, macrocycleNum: number, workoutNum?: number): Promise<LiftRecord[]>;

  /** Every record the program holds, in any macrocycle: what History's Lift History tab lists (#1453). */
  getAllLiftRecords(program: string): Promise<LiftRecord[]>;

  /**
   * The programs the user holds at least one record in, the non-cycle one included: what the
   * web's program pickers add to the custom programs and active template (#1454). A grouped query.
   */
  getRecordedPrograms(): Promise<string[]>;

  /**
   * The distinct `workoutNum`s with at least one logged record in the macrocycle. A grouped
   * query rather than `getLiftRecords` + a reduce, which fetched every column
   * of every row in the macrocycle to keep a handful of integers (issue #982).
   */
  getLoggedWorkoutNums(program: string, macrocycleNum: number): Promise<Set<number>>;

  /**
   * The macrocycle's records counted per workout, stored lift occurrence and whether they were
   * logged in a complex, without reading a set (#1019): what the macrocycle dashboard's weekly
   * Done counts, its `completedWorkoutNums` and its `loggedDates` are built from. Like {@link getLoggedWorkoutNums},
   * a grouped query, not `getLiftRecords` (#982).
   */
  getLoggedSetCounts(program: string, macrocycleNum: number): Promise<LoggedSetCount[]>;

  /** How many records the macrocycle holds, counted without reading them (#1180). */
  countLiftRecords(program: string, macrocycleNum: number): Promise<number>;

  /**
   * Each of `lifts`' last session before a workout, keyed by `liftIdFor` ({@link setsByLift}): the
   * sets of the latest other workout in the macrocycle dated on or before `before.through`
   * ({@link latestWorkoutByLift}), under any spelling of the lift (`liftSpellings`), and only the
   * lift's first occurrence in each workout. A lift with none is absent. What `GET /workouts/:n`
   * reports as each lift's `lastSession`, which a `double` lift plans from (#1252). Two narrow
   * queries, so the web no longer reads the whole macrocycle for it.
   */
  getLastSessions(
    program: string,
    macrocycleNum: number,
    lifts: readonly string[],
    before: LastSessionsBefore,
  ): Promise<Map<string, LiftRecord[]>>;

  /**
   * Every record of the given lifts dated on or before `through`, across all of the user's
   * programs and macrocycles — what a focus block summary needs, since focus blocks run on
   * a timeline of their own (#1056). Served by `@@index([userId, lift, date])`.
   *
   * Finds a lift under any stored spelling (`liftSpellings`, #1135), and each record keeps
   * the name it is stored under. With `from`, only records dated on or after it: the focus
   * plan read needs only the active blocks' ranges (#1221).
   */
  getRecordsForLifts(lifts: readonly string[], through: Date, from?: Date): Promise<LiftRecord[]>;

  /**
   * The `date`, `lift` and `notes` of every set of the given lifts with a non-empty note, across
   * all of the user's programs and macrocycles: what the weigh-in note scan reads (#1630). Finds a
   * lift under any stored spelling, like {@link getRecordsForLifts}, but leaves out unnoted sets and
   * every other column, since a bodyweight lift can hold years of sets (#1722).
   */
  getNotedSets(lifts: readonly string[]): Promise<NotedSet[]>;

  /**
   * The distinct lift names the program's records are stored under, in any macrocycle: where
   * the missing-training-max list starts (#1246). A grouped query: it returns no sets, but scans
   * one index entry per stored set in the program.
   */
  getLoggedLifts(program: string): Promise<string[]>;

  /**
   * Every record in the program, in any macrocycle, stored under exactly one of `lifts`. Unlike
   * {@link getRecordsForLifts} it doesn't expand spellings: pass names from {@link getLoggedLifts}.
   * Each record carries only the fields the missing-training-max list reads (`notes` is empty).
   */
  getProgramRecordsForLifts(program: string, lifts: readonly string[]): Promise<LiftRecord[]>;

  /**
   * Appends records for a program, silently skipping any whose natural key already exists.
   * Returns the number of rows actually inserted (i.e. excluding duplicates).
   * `imported` stores the sets with no save time (#2652): an import's sets were logged somewhere
   * else, at a time the app doesn't know, so the completion rate leaves them out.
   */
  appendLiftRecords(program: string, records: LiftRecord[], options?: { imported?: boolean }): Promise<number>;

  /**
   * Every set the user has stored on one of `slots`' dates under one of its lift's spellings
   * (#1135), in any program: what an import's count-based duplicate check
   * (`classifyLiftRecordRows`, proposal decision 13) compares a file with. Goes by the built-in
   * spellings alone, so a row stored as the text of a custom lift named like one can match it.
   */
  findStoredSets(slots: readonly SetSlot[]): Promise<LiftRecord[]>;

  /**
   * Applies `updates` to the set `id` names, or returns null when there is no such set. With
   * `check`, the check runs against the set as stored and the write happens only if it returns,
   * as one step: no other update of the set lands between the two, so two overlapping updates
   * can't each pass against the old set and together store one the check refuses (#1779). A check
   * that throws stops the write, and its error reaches the caller.
   */
  updateLiftRecord(
    program: string,
    id: string,
    updates: LiftRecordUpdates,
    check?: (stored: LiftRecord) => Promise<void>,
  ): Promise<LiftRecord | null>;

  /**
   * Deletes lift records by natural key for undo support.
   * Each key is encoded as `"macrocycleNum:workoutNum:YYYYMMDD:lift:setNum"`.
   * Returns the number of rows deleted.
   */
  deleteLiftRecordsByNaturalKeys(program: string, naturalKeys: string[]): Promise<number>;

  /**
   * Moves every set logged in one workout to `date` (#1997), as its date changes. Returns the
   * number of sets moved. Throws {@link workoutSetsCollideError}, moving none, when two of the
   * workout's sets, logged on different dates, have the same lift, occurrence and set number, so
   * they would become one set on `date`. In a request it runs in the request's transaction, so a
   * failure after it undoes it too.
   */
  moveWorkoutSets(program: string, macrocycleNum: number, workoutNum: number, date: Date): Promise<number>;

  /**
   * Gives the sets logged in each workout of `moves`' keys its value's workout number instead, in
   * one macrocycle (#2726), as a shortened macrocycle moves the workouts logged past its new end
   * onto its last days. The caller picks targets that hold no sets and are no source, so no set
   * merges into another. Returns the number of sets moved.
   */
  renumberWorkoutSets(program: string, macrocycleNum: number, moves: ReadonlyMap<number, number>): Promise<number>;

  /**
   * Each macrocycle's first and last record date, keyed by number, for the program, or for
   * just `macrocycleNum` when given. Numbers with no records are absent. A grouped query, so a
   * list of macrocycles reads no sets.
   */
  getMacrocycleDateRanges(program: string, macrocycleNum?: number): Promise<Map<number, DateRange>>;
}
