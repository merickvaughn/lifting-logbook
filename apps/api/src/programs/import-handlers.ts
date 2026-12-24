import type {
  ImportError,
  ImportKind,
  ImportPreview,
  ImportCommitResponse,
} from '@lifting-logbook/types';
import {
  NON_CYCLE_PROGRAM,
} from '@lifting-logbook/types/values';
import {
  SpreadsheetCell,
  LiftRecord,
  TrainingMax,
  StrengthGoalEntry,
  LiftingProgramSpec,
  ImportPreImage,
  parseLiftRecordNaturalKey,
  parseLiftRecords,
  parseTrainingMaxes,
  parseStrengthGoals,
  parseLiftingProgramSpec,
  validateProgramSpecImport,
  buildLiftRecordsPreview,
  buildTrainingMaxPreview,
  buildStrengthGoalPreview,
  buildProgramSpecPreview,
  buildLiftRecordsPreImage,
  buildTrainingMaxPreImage,
  buildStrengthGoalPreImage,
  buildProgramSpecPreImage,
  classifyLiftRecordRows,
  countChangedSkips,
  ClassifiedLiftRecordRow,
  pairWithRowNumber,
  buildSkippedDetail,
  skippedDetailOf,
  liftRecordLabel,
  withImportProgram,
  withOccurrence,
  ComplexImportRow,
  CustomLiftImportRow,
  SavedGroupImportRow,
  DayGroupImportRow,
  EquipmentImportRow,
  complexIdOf,
  complexLift,
} from '@lifting-logbook/core';
import { RepositoryBundle } from '../ports/factory';
import { complexesHandler } from './complex-import';
import { customLiftsHandler } from './custom-lift-import';
import { savedGroupsHandler } from './saved-group-import';
import { dayGroupsHandler } from './day-group-import';
import { equipmentHandler } from './equipment-import';
import { liftNamesFor } from './effective-slot-map.util';
import { legacyRowsPreImage, lockForImport, nonCycleRowsPreImage, placeFileRows } from './macrocycle-history.util';
import {
  NON_CYCLE_MACROCYCLE_NUM,
  ensureNonCycleRow,
  nextNonCycleWorkoutNum,
} from './non-cycle.util';
import { renumberProgram } from './macrocycle-renumbering';
import { storeStandingSwaps, type LoggingSet } from './standing-swaps.util';
import { currentMacrocycleOrFirst } from './workout-day.util';
import { withBuiltInComplexes } from '../lifts/barbell-complex.util';

export interface ImportHandler<T> {
  parse(table: SpreadsheetCell[][]): T[];
  validate(parsed: T[]): { valid: T[]; errors: ImportError[] };
  preview(
    valid: T[],
    program: string,
    repos: RepositoryBundle,
  ): Promise<ImportPreview>;
  commit(
    valid: T[],
    program: string,
    repos: RepositoryBundle,
  ): Promise<Omit<ImportCommitResponse, 'destination' | 'batchId' | 'split'> & { preImage: ImportPreImage }>;
}

/** Each lift the rows name, once, in first-seen order: a commit's `lifts` (#1273). */
export function liftsOf(rows: readonly Pick<LiftRecord, 'lift'>[]): string[] {
  return [...new Set(rows.map((r) => r.lift))];
}

/**
 * The workouts an import is about to start (#2850): those its rows name that have no stored set yet,
 * read before the rows are written. The import marks them ended once it writes the rows
 * (`IWorkoutEndMarkRepository.endWorkouts`), before the program is renumbered, which moves the marks
 * with their sets: an imported workout is history, so it reads done rather than partly logged
 * (#2797). A workout the lifter had already logged sets in keeps whatever mark it had, so undoing
 * the import has no mark to restore. The non-cycle program keeps no marks.
 */
export async function workoutsImportStarts(
  repos: Pick<RepositoryBundle, 'liftRecord'>,
  program: string,
  rows: readonly Pick<LiftRecord, 'macrocycleNum' | 'workoutNum'>[],
): Promise<{ macrocycleNum: number; workoutNum: number }[]> {
  if (program === NON_CYCLE_PROGRAM) return [];
  const byMacrocycle = workoutsByMacrocycle(rows);
  const starts: { macrocycleNum: number; workoutNum: number }[] = [];
  for (const [macrocycleNum, workoutNums] of byMacrocycle) {
    const logged = await repos.liftRecord.getLoggedWorkoutNums(program, macrocycleNum);
    for (const workoutNum of workoutNums) if (!logged.has(workoutNum)) starts.push({ macrocycleNum, workoutNum });
  }
  return starts;
}

/**
 * Clears the end mark of each workout that deleting these sets left with none (#2850), so logging
 * it again starts it as partly logged rather than done. `keys` are lift-record natural keys.
 */
export async function clearEmptiedWorkoutsEnd(
  repos: Pick<RepositoryBundle, 'liftRecord' | 'workoutEndMark'>,
  program: string,
  keys: readonly string[],
): Promise<void> {
  if (program === NON_CYCLE_PROGRAM) return;
  const sets = keys.flatMap((key) => parseLiftRecordNaturalKey(key) ?? []);
  for (const [macrocycleNum, workoutNums] of workoutsByMacrocycle(sets)) {
    const logged = await repos.liftRecord.getLoggedWorkoutNums(program, macrocycleNum);
    const emptied = [...workoutNums].filter((workoutNum) => !logged.has(workoutNum));
    if (emptied.length > 0) await repos.workoutEndMark.clearEnds(program, macrocycleNum, emptied);
  }
}

function workoutsByMacrocycle(rows: readonly Pick<LiftRecord, 'macrocycleNum' | 'workoutNum'>[]): Map<number, Set<number>> {
  const byMacrocycle = new Map<number, Set<number>>();
  for (const { macrocycleNum, workoutNum } of rows) {
    byMacrocycle.set(macrocycleNum, (byMacrocycle.get(macrocycleNum) ?? new Set<number>()).add(workoutNum));
  }
  return byMacrocycle;
}

/**
 * Stores the standing swaps of each workout whose first sets the rows are (#2535), as the first set
 * a page logs does: a file's rows can join the current macrocycle (`placeFileRows`), and only its
 * workouts plan swaps, so rows placed elsewhere are skipped without a read. A slot an imported set
 * is in keeps its lift. A complex round's row is in no slot.
 */
async function storeImportedWorkoutsSwaps(repos: RepositoryBundle, program: string, rows: readonly LiftRecord[]): Promise<void> {
  const current = (await currentMacrocycleOrFirst(repos, program)).macrocycleNum;
  const byWorkout = new Map<number, LoggingSet[]>();
  for (const r of rows) {
    if (r.macrocycleNum !== current) continue;
    const sets = byWorkout.get(r.workoutNum) ?? [];
    if (r.complex === undefined) sets.push({ lift: r.lift, occurrence: r.occurrence ?? 0 });
    byWorkout.set(r.workoutNum, sets);
  }
  for (const [workoutNum, sets] of byWorkout) await storeStandingSwaps(repos, program, current, workoutNum, sets);
}

/**
 * Writes the rows of an import path that takes macrocycle numbers from a file
 * (`POST lift-records/import` and flag-off commits), under the lock the caller holds exclusively.
 * Rows are classified by counting against what's stored (proposal decision 13) in JS before
 * writing, so `toCreate` is exactly what should be written and `createMany`'s
 * `skipDuplicates` is a backstop (#884). The file's numbers then only group the rows
 * (`placeFileRows`), and the program renumbers by date. `toCreate` and `legacyNums` carry the
 * numbers as stored after that, for the batch's pre-image.
 */
export async function writeFileNumberRows(
  repos: RepositoryBundle,
  program: string,
  records: LiftRecord[],
): Promise<{
  classified: ClassifiedLiftRecordRow<{ r: LiftRecord; row: number }, LiftRecord>[];
  toCreate: LiftRecord[];
  /** The non-cycle rows created, as stored. */
  nonCycle: LiftRecord[];
  created: number;
  legacyNums: number[];
}> {
  const classified = classifyLiftRecordRows(pairWithRowNumber(records), ({ r }) => r, await repos.liftRecord.findStoredSets(records));
  const allCreating = classified
    .filter((c) => c.kind === 'create')
    .map(({ row: { r }, occurrence }) => {
      const { occurrence: _fileOccurrence, ...rest } = r;
      return { ...rest, ...withOccurrence(occurrence) };
    });
  // A row whose `Program` is `non-cycle` is stored as a non-cycle workout (decision 23, #1184).
  const creating = allCreating.filter((r) => r.program !== NON_CYCLE_PROGRAM);
  const nonCycle = await placeNonCycleRows(
    repos,
    allCreating.filter((r) => r.program === NON_CYCLE_PROGRAM),
  );
  // The program's macrocycles each file number's skipped rows were found in.
  const pairedNums = new Map<number, Set<number>>();
  for (const { row: { r }, paired } of classified) {
    if (paired?.program !== program || r.program === NON_CYCLE_PROGRAM) continue;
    pairedNums.set(r.macrocycleNum, (pairedNums.get(r.macrocycleNum) ?? new Set<number>()).add(paired.macrocycleNum));
  }
  const { nums, legacyNums } = await placeFileRows(repos, program, creating, pairedNums);
  const placedRows = creating.map((r, i) => ({ ...r, macrocycleNum: nums[i] ?? r.macrocycleNum }));
  await storeImportedWorkoutsSwaps(repos, program, placedRows);
  const started = await workoutsImportStarts(repos, program, placedRows);
  const created =
    (await repos.liftRecord.appendLiftRecords(program, placedRows, { imported: true })) +
    (nonCycle.length > 0 ? await repos.liftRecord.appendLiftRecords(NON_CYCLE_PROGRAM, nonCycle, { imported: true }) : 0);
  await repos.workoutEndMark.endWorkouts(program, started);
  const changes = await renumberProgram(repos, program);
  const renumbered = (n: number) => changes.get(n) ?? n;
  return {
    classified,
    toCreate: placedRows.map((r) => ({ ...r, macrocycleNum: renumbered(r.macrocycleNum) })),
    nonCycle,
    created,
    legacyNums: legacyNums.map(renumbered),
  };
}

/**
 * Numbers a file's non-cycle rows as workouts after every stored one, one workout per date and
 * file workout number in date order, so two on one date stay separate and nothing joins a
 * stored workout. The non-cycle macrocycle gets its row on first use. The caller holds the lock
 * exclusively, as starting a non-cycle workout does.
 */
export async function placeNonCycleRows(
  repos: Pick<RepositoryBundle, 'liftRecord' | 'macrocycle'>,
  rows: LiftRecord[],
): Promise<LiftRecord[]> {
  if (rows.length === 0) return [];
  const groupOf = (r: LiftRecord) => `${r.date.getTime()}|${r.workoutNum}`;
  const ordered = [...rows].sort((a, b) => a.date.getTime() - b.date.getTime() || a.workoutNum - b.workoutNum);
  const groups = [...new Set(ordered.map(groupOf))];
  await ensureNonCycleRow(repos, ordered[0]?.date ?? new Date());
  const next = await nextNonCycleWorkoutNum(repos);
  const numbers = new Map(groups.map((g, i) => [g, next + i]));
  return rows.map((r) => ({
    ...r,
    program: NON_CYCLE_PROGRAM,
    macrocycleNum: NON_CYCLE_MACROCYCLE_NUM,
    workoutNum: numbers.get(groupOf(r)) ?? next,
  }));
}

const liftRecordsHandler: ImportHandler<LiftRecord> = {
  parse: parseLiftRecords,
  // Never actually called: resolveImportRows (import-use-cases/import-rows.ts) special-cases 'lift-records' to
  // validate against a custom-lift-aware slot map (effectiveSlotMapFor) instead of
  // calling this closure (#911) — a bare DEFAULT_SLOT_MAP here would silently stop
  // recognizing a user's custom lifts. Throws rather than falling back to the wrong
  // slot map, so a future refactor that accidentally drops that special-case (e.g.
  // "simplifying" commit() to call handler.validate uniformly) fails loudly in tests
  // instead of silently regressing custom-lift recognition.
  validate: (): never => {
    throw new Error(
      "liftRecordsHandler.validate must not be called directly for 'lift-records' — " +
        'resolveImportRows validates this destination against a custom-lift-aware ' +
        'slot map via effectiveSlotMapFor instead (see effective-slot-map.util.ts, issue #911).',
    );
  },
  async preview(valid, program, repos) {
    const records = valid.map((r) => withImportProgram(r, program));
    return buildLiftRecordsPreview(records, await repos.liftRecord.findStoredSets(records));
  },
  async commit(valid, program, repos) {
    // No page write runs while a file's numbers are written (proposal decision 13).
    await lockForImport(repos);
    // Row numbers below are batch-relative — 1-based within *this* commit
    // batch, i.e. after any Phase 3 excludeKeys/splitDest filtering
    // resolveImportRows already applied. For a plain commit (neither) that matches
    // the original CSV data-row number; positions shift when rows were
    // excluded or split to a second destination ahead of this call. See
    // ImportCommitResponse.skippedDetail (issue #891) for the full contract.
    const { classified, toCreate, nonCycle, created, legacyNums } = await writeFileNumberRows(
      repos,
      program,
      valid.map((r) => withImportProgram(r, program)),
    );
    const liftNames = await liftNamesFor(repos);
    // `skipped` is derived from `created` (the DB's actual insert count), not
    // `toCreate.length` (what JS classification expected to write): a
    // concurrent import racing between findStoredSets and
    // appendLiftRecords can insert a colliding row in between, so the DB
    // writes fewer rows than toCreate — deriving from toCreate.length would
    // silently drop that row from both totals. This keeps
    // created + skipped === classified.length (every input row accounted
    // for) even under that race; buildLiftRecordsPreImage(toCreate) is a
    // narrower residual — it still records the raced-out row as created for
    // undo purposes, since createMany's count doesn't say which row lost the
    // race. `skippedDetail` (via buildSkippedDetail) is narrower still — see
    // its doc comment for why a raced-out row has no entry there.
    return {
      created,
      updated: 0,
      skipped: classified.length - created,
      ...skippedDetailOf(buildSkippedDetail(classified, (r) => liftRecordLabel(r, liftNames))),
      changed: countChangedSkips(classified, ({ r }) => r),
      // Created rows only, by design: a lift whose rows were all skipped wasn't brought in by
      // this import, and Settings still lists it if it has no max (#1273).
      lifts: liftsOf(toCreate),
      preImage: {
        ...buildLiftRecordsPreImage(toCreate),
        ...legacyRowsPreImage(legacyNums),
        ...nonCycleRowsPreImage(nonCycle),
      },
    };
  },
};

const trainingMaxesHandler: ImportHandler<TrainingMax> = {
  parse: parseTrainingMaxes,
  // Never actually called: the import use cases special-case 'training-maxes' to
  // validate against a custom-lift-aware slot map (effectiveSlotMapFor) instead
  // of calling this closure (#914) — validateTrainingMaxImport's own
  // DEFAULT_SLOT_MAP default parameter means a bare handler.validate(parsed)
  // call here would silently succeed with the wrong (non-custom-lift-aware)
  // result rather than failing loudly, so this throws instead, mirroring
  // liftRecordsHandler.validate below (issue #911) rather than leaving the
  // silently-wrong fallback reachable.
  validate: (): never => {
    throw new Error(
      "trainingMaxesHandler.validate must not be called directly for 'training-maxes' — " +
        'the import use cases validate this destination against a custom-lift-aware slot map ' +
        'via effectiveSlotMapFor instead (see effective-slot-map.util.ts, issue #914).',
    );
  },
  async preview(valid, program, repos) {
    const existing = await repos.trainingMax.getTrainingMaxes(program);
    return buildTrainingMaxPreview(valid, existing, await liftNamesFor(repos));
  },
  async commit(valid, program, repos) {
    const existing = await repos.trainingMax.getTrainingMaxes(program);
    const result = await repos.trainingMax.importTrainingMaxes(program, valid);
    return { ...result, preImage: buildTrainingMaxPreImage(valid, existing) };
  },
};

const strengthGoalsHandler: ImportHandler<StrengthGoalEntry> = {
  parse: parseStrengthGoals,
  // Never actually called: the import use cases special-case 'strength-goals' to
  // validate against a custom-lift-aware slot map (effectiveSlotMapFor) instead
  // of calling this closure (#914) — see trainingMaxesHandler.validate above for
  // why this throws rather than silently falling back to DEFAULT_SLOT_MAP.
  validate: (): never => {
    throw new Error(
      "strengthGoalsHandler.validate must not be called directly for 'strength-goals' — " +
        'the import use cases validate this destination against a custom-lift-aware slot map ' +
        'via effectiveSlotMapFor instead (see effective-slot-map.util.ts, issue #914).',
    );
  },
  async preview(valid, program, repos) {
    const existing = await repos.strengthGoal.getGoals(program);
    return buildStrengthGoalPreview(valid, existing, await liftNamesFor(repos));
  },
  async commit(valid, program, repos) {
    const existing = await repos.strengthGoal.getGoals(program);
    const result = await repos.strengthGoal.importGoals(program, valid);
    return { ...result, preImage: buildStrengthGoalPreImage(valid, existing) };
  },
};

/**
 * The rows with each `complex:<x>` resolved to the account's complex (#1514): `x` is kept when it
 * is one of the account's complex ids, and otherwise read as a name, ignoring case, which is how
 * an export writes a complex so another account can read it. `names` gives each resolved complex
 * id its name, for the preview's labels; `unknown` holds the `x` no complex matched, whose rows are
 * stored as written and plan nothing until the row is changed.
 */
async function withAccountComplexes(
  rows: LiftingProgramSpec[],
  repos: RepositoryBundle,
): Promise<{ rows: LiftingProgramSpec[]; names: Map<string, string>; unknown: Set<string> }> {
  const names = new Map<string, string>();
  const unknown = new Set<string>();
  if (!rows.some((r) => complexIdOf(r.lift) !== undefined)) return { rows, names, unknown };
  const own = await repos.barbellComplex.list();
  // A built-in complex is matched by its id only (#1818): a row naming a complex by name means
  // one of the account's, so a file's complex named like a built-in never becomes the built-in.
  // The same spelling first, since an account can hold `Bear` and `bear`.
  const byName = new Map(own.map((c) => [c.name, c]));
  const byLowerName = new Map(own.map((c) => [c.name.toLowerCase(), c]));
  for (const c of withBuiltInComplexes(own)) names.set(c.id, c.name);
  const resolved = rows.map((r) => {
    const named = complexIdOf(r.lift);
    if (named === undefined || names.has(named)) return r;
    const complex = byName.get(named.trim()) ?? byLowerName.get(named.trim().toLowerCase());
    if (!complex) {
      unknown.add(named);
      return r;
    }
    return { ...r, lift: complexLift(complex.id) };
  });
  return { rows: resolved, names, unknown };
}

const programSpecHandler: ImportHandler<LiftingProgramSpec> = {
  parse: parseLiftingProgramSpec,
  validate: validateProgramSpecImport,
  async preview(valid, program, repos) {
    const existing = await repos.liftingProgramSpec.getProgramSpec(program);
    const { rows, names, unknown } = await withAccountComplexes(valid, repos);
    // A complex row reads by the complex's name, not its id, and one the account lacks says so.
    const preview = buildProgramSpecPreview(rows, existing, (lift) => {
      const id = complexIdOf(lift);
      return (id === undefined ? undefined : names.get(id)) ?? lift;
    });
    for (const delta of preview.deltas) {
      const row = delta.rowIndex === undefined ? undefined : rows[delta.rowIndex - 1];
      const named = row && complexIdOf(row.lift);
      if (named !== undefined && unknown.has(named)) {
        delta.message = `This account has no complex named "${named}". Import complexes.csv first, or this row plans nothing`;
      }
    }
    return preview;
  },
  async commit(valid, program, repos) {
    const existing = await repos.liftingProgramSpec.getProgramSpec(program);
    const { rows } = await withAccountComplexes(valid, repos);
    const result = await repos.liftingProgramSpec.saveProgramSpec(program, rows);
    return { ...result, preImage: buildProgramSpecPreImage(rows, existing) };
  },
};

export const IMPORT_HANDLERS: Record<
  ImportKind,
  ImportHandler<
    LiftRecord | TrainingMax | StrengthGoalEntry | LiftingProgramSpec | ComplexImportRow | CustomLiftImportRow | SavedGroupImportRow | DayGroupImportRow | EquipmentImportRow
  >
> = {
  'lift-records': liftRecordsHandler,
  'training-maxes': trainingMaxesHandler,
  'strength-goals': strengthGoalsHandler,
  'program-spec': programSpecHandler,
  complexes: complexesHandler,
  'custom-lifts': customLiftsHandler,
  groups: savedGroupsHandler,
  'day-groups': dayGroupsHandler,
  equipment: equipmentHandler,
};
