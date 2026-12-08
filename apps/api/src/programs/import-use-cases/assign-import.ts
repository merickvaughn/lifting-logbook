import { ImportAssignResponse } from '@lifting-logbook/types';
import {
  BUILT_IN_KNOWN_PROGRAMS,
  LiftRecord,
  segmentLiftHistory,
  toLiftHistoryRecord,
  isLiftRecordExport,
} from '@lifting-logbook/core';
import type { SpreadsheetCell } from '@lifting-logbook/core';
import { RepositoryBundle } from '../../ports/factory';
import {
  assignImportDate,
  assignLifts,
  assignProgramOptions,
  assignResponse,
  splitMaxCounts,
} from '../import-assign';
import { placeSuggestedStretches } from '../import-stored';
import { continueOffer } from '../import-continue';
import { liftNamesOf, progressionSettingsFor } from '../effective-slot-map.util';
import { RowChoices, resolveImportRows } from './import-rows';
import { importLogger as logger } from './import-logger';

/** The file as Assign reads it: its cells, with Review's choices and the lifter's day. */
export interface AssignFileInput {
  program: string;
  /** The file's cells, header row first, with Review's column remapping applied. */
  table: SpreadsheetCell[][];
  choices: RowChoices & {
    /** The lifter's day, `YYYY-MM-DD` (#1427). */
    today: string | undefined;
  };
}

export interface AssignImportInput extends AssignFileInput {
  /** The suggestion provider's name the Assign step shows, or null with none configured (#1174). */
  suggestionsProvider: string | null;
}

/**
 * `mode=assign` (#1253): the rules' grouping of the file into suggested macrocycles, after
 * Review's lift overrides and exclusions (proposal decision 16). Its rows are the commit's
 * (`resolveImportRows` with `assign`). Nothing is written.
 */
export async function assignImport(repos: RepositoryBundle, input: AssignImportInput): Promise<ImportAssignResponse> {
  const { program } = input;
  const started = Date.now();
  const { importDate, exported, split, liftRecords, splitMaxes, undated, customPrograms, segmented } =
    await segmentForAssign(repos, input);
  const knownPrograms = [...BUILT_IN_KNOWN_PROGRAMS, ...customPrograms];
  const stored = await placeSuggestedStretches(repos, segmented.stretches, knownPrograms);
  // Read once for the lifts' names and their progression settings.
  const customLifts = await repos.customLift.list();
  const liftNames = liftNamesOf(customLifts);
  const progression = await progressionSettingsFor(repos, await repos.userSettings.getSettings(), customLifts);
  const response = assignResponse(
    segmented,
    {
      importDate,
      undatedRows: undated,
      exported,
      programs: assignProgramOptions(customPrograms),
      lifts: assignLifts(new Set(liftRecords.map((r) => r.lift)), knownPrograms, progression, liftNames),
      stored,
      ...(split ? { split: await splitMaxCounts(splitMaxes, segmented.stretches, program, repos) } : {}),
      suggestionsProvider: input.suggestionsProvider,
      continueOffer: await continueOffer(repos, segmented.stretches, stored, {
        importDate,
        programs: knownPrograms,
        progression,
        liftNames,
      }),
    },
    liftNames,
  );

  // Counts only: rows, lift names and notes are the lifter's data (proposal Observability).
  logger.log(
    {
      keptRows: liftRecords.length + splitMaxes.length + undated,
      sessions: response.sessions,
      stretches: response.stretches.length,
      unmatchedStretches: response.stretches.filter((s) => !s.matched).length,
      loneSessions: response.lone.length,
      nonCycleSessions: response.nonCycle.length,
      unnumberedSessions: response.unnumbered.length,
      conflicts: response.conflicts.length,
      joiningStretches: stored.filter((s) => s.kind === 'joins').length,
      alreadyImportedStretches: stored.filter((s) => s.kind === 'already-imported').length,
      overlappingStretches: stored.filter((s) => s.kind === 'overlaps').length,
      undatedRows: response.undatedRows,
      exported,
      splitChanges: response.split?.changes ?? 0,
      splitOlderThanCurrent: response.split?.olderThanCurrent ?? 0,
      continueOffered: response.continue !== null,
      durationMs: Date.now() - started,
    },
    'Import assign (#1253)',
  );
  return response;
}

/**
 * The file as Assign reads it (#1253): its rows after Review's edits, and the rules' grouping of
 * them. `mode=assign` and the suggestion request (#1174) both start here, so the model is asked
 * about exactly the grouping the lifter sees.
 */
export async function segmentForAssign(repos: RepositoryBundle, { program, table, choices }: AssignFileInput) {
  const importDate = assignImportDate(choices.today);
  // An export isn't split: its sets are sets, whatever their notes say (decision 22).
  const exported = isLiftRecordExport(table[0] ?? []);
  const split = choices.splitDest && !exported;
  const { rows, splitMaxes, undated } = await resolveImportRows(
    'lift-records',
    table,
    repos,
    { excludeKeys: choices.excludeKeys, liftOverrides: choices.liftOverrides, splitDest: split },
    { assign: true, importDate },
  );
  const liftRecords = rows as LiftRecord[];
  const customPrograms = await repos.customProgram.listKnownPrograms();
  const segmented = segmentLiftHistory(liftRecords.map(toLiftHistoryRecord), {
    importDate,
    sourceProgram: program,
    customPrograms,
    // An export pairs rows by file macrocycle; the commit places any other file by date.
    placeByDate: !exported,
  });
  return { importDate, exported, split, liftRecords, splitMaxes, undated, customPrograms, segmented };
}
