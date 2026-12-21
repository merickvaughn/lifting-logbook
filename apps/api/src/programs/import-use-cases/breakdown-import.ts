import { ImportBreakdown, ImportCommitResponse, ImportDryRunResponse, ImportWriteResult } from '@lifting-logbook/types';
import {
  BUILT_IN_KNOWN_PROGRAMS,
  buildSkippedDetail,
  skippedDetailOf,
  liftRecordLabel,
  LiftRecord,
  buildTrainingMaxPreview,
  buildTrainingMaxPreImage,
  fileMacrocycleKeys,
  toLiftHistoryRecord,
} from '@lifting-logbook/core';
import type { SpreadsheetCell } from '@lifting-logbook/core';
import { randomUUID } from 'crypto';
import { RepositoryBundle } from '../../ports/factory';
import { RequestConflictError, RequestError, RequestUnavailableError } from '../../ports/errors';
import { requestErrorStatus } from '../../common/filters/request-error.filter';
import { liftsOf } from '../import-handlers';
import { planSplitMaxes } from '../import-assign';
import {
  ContinuePlan,
  ContinueRefusedError,
  ContinueRun,
  applyContinue,
  liveMacrocycle,
  planContinue,
  removableId,
  removeLive,
} from '../import-continue';
import {
  BreakdownBatch,
  BreakdownMismatchError,
  PlacedBreakdown,
  placeBreakdown,
  planBreakdown,
  programCovering,
  writeBreakdown as writePlannedBreakdown,
} from '../import-breakdown';
import { lockForAssignedImport } from '../macrocycle-history.util';
import { replaceStoredHistory } from '../import-overwrite';
import { describeFailure } from '../../observability/describe-failure';
import { liftNamesFor } from '../effective-slot-map.util';
import { resolveImportRows } from './import-rows';
import { previewCounts, sumCounts } from './import-write';
import { importLogger as logger } from './import-logger';

/** What a commit or dry run with an Assign breakdown was asked to do (#1254). */
export interface BreakdownChoices {
  breakdown: ImportBreakdown;
  excludeKeys: Set<string>;
  liftOverrides: Record<string, string>;
  splitDest: boolean;
  exported: boolean;
  /** What a joined macrocycle's suggested status is judged against (#1255). */
  importDate: Date;
}

export type BreakdownImportInput = {
  program: string;
  /** The file's cells, header row first, with Review's column remapping applied. */
  table: SpreadsheetCell[][];
  choices: BreakdownChoices;
  /** A commit names whose batches it saves; a dry run saves none. */
} & ({ mode: 'dry-run' } | { mode: 'commit'; userId: string });

/**
 * `mode=dry-run` and `mode=commit` with the lifter's confirmed Assign breakdown (#1254,
 * proposal decision 17). The file is re-parsed with Review's edits, as `mode=assign` reads it,
 * and the breakdown is checked against it before anything is written (400
 * `breakdown-mismatch`). Each stretch with a new row becomes an `imported` macrocycle under its
 * program, rows already stored are skipped (decision 13), and split rows go to the program of
 * the stretch covering their date (decision 10). The commit saves one batch per program, the
 * Source program's first with the others grouped under it, and a failed save fails the whole
 * request, so its transaction writes nothing.
 */
export function importBreakdown(
  repos: RepositoryBundle,
  input: Extract<BreakdownImportInput, { mode: 'commit' }>,
): Promise<ImportCommitResponse>;
export function importBreakdown(
  repos: RepositoryBundle,
  input: Extract<BreakdownImportInput, { mode: 'dry-run' }>,
): Promise<ImportDryRunResponse>;
export async function importBreakdown(
  repos: RepositoryBundle,
  input: BreakdownImportInput,
): Promise<ImportCommitResponse | ImportDryRunResponse> {
  // An overwrite's dry run removes the scope's rows to count against what's left, then puts
  // them back (#1182).
  if (input.mode === 'dry-run' && input.choices.breakdown.overwrite) {
    return repos.trainingData.discardChanges(() => writeBreakdown(repos, input));
  }
  return writeBreakdown(repos, input);
}

/** See {@link importBreakdown}, which runs this. */
async function writeBreakdown(
  repos: RepositoryBundle,
  input: BreakdownImportInput,
): Promise<ImportCommitResponse | ImportDryRunResponse> {
  const { mode, program, table, choices } = input;
  const started = Date.now();
  const { rows, splitMaxes, undated, droppedModifications } = await resolveImportRows(
    'lift-records',
    table,
    repos,
    choices,
    { assign: true, importDate: choices.importDate },
  );
  const customPrograms = await repos.customProgram.listKnownPrograms();
  const programs = [...BUILT_IN_KNOWN_PROGRAMS, ...customPrograms];
  let placed: PlacedBreakdown;
  try {
    const ids = new Set(programs.map((p) => p.id));
    placed = placeBreakdown(
      rows as LiftRecord[],
      choices.breakdown,
      // An export's rows pair with its macrocycles as `mode=assign` grouped them.
      choices.exported
        ? {
            exported: true,
            programs: ids,
            fileKeys: fileMacrocycleKeys((rows as LiftRecord[]).map(toLiftHistoryRecord), {
              importDate: choices.importDate,
              sourceProgram: program,
              customPrograms,
            }),
          }
        : { exported: false, programs: ids },
    );
  } catch (err) {
    // The reason only: the message names the lifter's dates and programs.
    if (err instanceof BreakdownMismatchError) {
      logger.warn(
        { mode, reason: err.reason, stretches: choices.breakdown.stretches.length },
        'Import breakdown mismatch (#1254)',
      );
    }
    throw err;
  }
  // A commit reads what's stored and writes under the import lock, so a second commit of the
  // same file gets a 409 rather than writing it twice (decision 13). An overwrite's dry run
  // deletes and renumbers before rolling back, so it takes the lock too, in the commit's order,
  // rather than meet a page write's lock the other way round (#1182).
  if (mode === 'commit' || choices.breakdown.overwrite) {
    try {
      await lockForAssignedImport(repos);
    } catch (err) {
      if (err instanceof RequestConflictError) logger.warn({ mode }, 'Import breakdown refused: another import is running (#1254)');
      throw err;
    }
  }
  // Replacing stored history comes first, so the file's rows are planned against what's left
  // (#1182, decision 19): a row it removes is no longer a duplicate.
  const overwrite = choices.breakdown.overwrite;
  let overwritten: Awaited<ReturnType<typeof replaceStoredHistory>> | null = null;
  if (overwrite) {
    try {
      overwritten = await replaceStoredHistory(repos, overwrite, {
        programs,
        asOf: choices.importDate,
        now: new Date(),
        dryRun: mode === 'dry-run',
      });
    } catch (err) {
      // Counts only: what was stored is the lifter's data (proposal Observability).
      if (err instanceof RequestUnavailableError) {
        // Nest doesn't log a request error, so why the backup failed is logged here, without
        // a Prisma error's message, which can quote the lifter's rows.
        logger.error(
          { mode, scope: overwrite.scope.kind, status: requestErrorStatus(err), ...describeFailure(err.cause) },
          'Import overwrite failed (#1182)',
        );
      } else if (err instanceof RequestError) {
        logger.warn({ mode, scope: overwrite.scope.kind, status: requestErrorStatus(err) }, 'Import overwrite refused (#1182)');
      }
      throw err;
    }
  }
  // The run the lifter continues as current (#1180), checked before anything is written.
  const continueChoice = choices.breakdown.continue;
  const continuedSpec = continueChoice ? placed.stretches[continueChoice.stretch]?.spec : undefined;
  // The run's program's live macrocycle, read once, so placing and planning the continue agree. An
  // empty one, which continuing removes, isn't placed against (#1354).
  const live = continuedSpec ? await liveMacrocycle(repos, continuedSpec.program) : null;
  const plan = await planBreakdown(repos, placed, programs, removableId(live));
  let continuePlan: ContinuePlan | null = null;
  if (continueChoice) {
    const placedRun = placed.stretches[continueChoice.stretch];
    const planned = plan.stretches.find((s) => s.spec === continuedSpec);
    const run: ContinueRun | undefined = placedRun?.span
      ? {
          program: placedRun.spec.program,
          ...placedRun.span,
          workoutNums: planned?.creating.map((r) => r.workoutNum) ?? [],
          placement: planned?.stored.kind ?? 'already-imported',
          // A row the plan doesn't create is stored already, in some program.
          someStored: (planned?.creating.length ?? 0) < placedRun.rows.length,
        }
      : undefined;
    const others = placed.stretches.flatMap((s, i) =>
      i !== continueChoice.stretch && s.span ? [{ program: s.spec.program, ...s.span }] : [],
    );
    try {
      continuePlan = await planContinue(repos, continueChoice, run, others, live, { programs, importDate: choices.importDate });
    } catch (err) {
      if (err instanceof ContinueRefusedError) {
        logger.warn({ mode, reason: err.reason }, 'Import breakdown continue refused (#1180)');
      }
      throw err;
    }
  }
  const split = await planSplitMaxes(splitMaxes, programCovering(placed.stretches, program), repos);
  const splitRows = [...split.byProgram.values()];
  const splitWrites = splitRows.reduce((n, s) => n + s.writes.length, 0);
  const extended = plan.stretches.filter((s) => s.stored.kind === 'joins').length;
  const assigned = {
    macrocycles: plan.stretches.length - extended,
    extended,
    nonCycleSessions: placed.nonCycleSessions,
    excludedSessions: placed.excludedSessions,
    undatedRows: undated,
    changed: plan.changed,
    splitOlderThanCurrent: split.olderThanCurrent,
    droppedModifications,
  };

  let created: number;
  let splitCounts: ImportWriteResult | null = null;
  let batchId: string | null = null;
  if (input.mode === 'dry-run') {
    created = plan.classified.filter((c) => c.kind === 'create').length;
    if (splitMaxes.length > 0) {
      splitCounts = sumCounts(
        splitRows.map((s) => previewCounts(buildTrainingMaxPreview(s.writes, s.existing, new Map()))),
      );
    }
  } else {
    // An empty live macrocycle goes before the run is written, so the run is numbered by date.
    const removedLive = continuePlan ? await removeLive(repos, continuePlan) : null;
    const written = await writePlannedBreakdown(repos, program, plan, {
      programs,
      importDate: choices.importDate,
      ...(continuedSpec ? { continued: continuedSpec } : {}),
    });
    created = written.created;
    const batches = written.batches;
    if (splitMaxes.length > 0) {
      const results: ImportWriteResult[] = [];
      for (const [splitProgram, { existing, writes }] of split.byProgram) {
        if (writes.length === 0) continue;
        results.push(await repos.trainingMax.importTrainingMaxes(splitProgram, writes));
        const batch = batches.get(splitProgram) ?? { preImage: {}, macrocycles: { created: [], extended: [], chosen: [] } };
        Object.assign(batch.preImage, buildTrainingMaxPreImage(writes, existing));
        batches.set(splitProgram, batch);
      }
      splitCounts = sumCounts(results);
    }
    if (continuePlan) {
      if (!written.continuedId) throw new Error('The continued run was not created');
      // The run's rows were written under its program, so its batch is there.
      const batch = batches.get(continuePlan.program);
      if (!batch) throw new Error(`No batch for the continued run's program ${continuePlan.program}`);
      batch.macrocycles.continued = await applyContinue(repos, continuePlan, written.continuedId, {
        importDate: choices.importDate,
        preImage: batch.preImage,
        removed: removedLive,
      });
    }
    // The Source batch names the backup, which undoing it restores (#1182).
    const source = batches.get(program);
    if (source && overwritten?.snapshot) source.macrocycles.overwrite = { snapshotId: overwritten.snapshot.id };
    batchId = await saveBatchGroup(repos, input.userId, program, batches);
  }
  // A split row not written is older than its program's max or than a newer row of its lift.
  const splitResult = splitCounts && {
    destination: 'training-maxes' as const,
    ...splitCounts,
    skipped: splitCounts.skipped + splitMaxes.length - splitWrites,
  };
  const skipped = plan.classified.length - created;

  // Counts only: rows, lift names and notes are the lifter's data (proposal Observability).
  logger.log(
    {
      mode,
      stretches: choices.breakdown.stretches.length,
      ...assigned,
      created,
      duplicates: skipped,
      splitChanges: split.changes,
      exported: choices.exported,
      continued: continuePlan !== null,
      // Exclusive: an empty live macrocycle is removed, not ended (#1354).
      continueEndedLive: (continuePlan?.live?.sets ?? 0) > 0,
      continueRemovedLive: continuePlan?.live?.sets === 0,
      continueMaxesWritten: continuePlan?.maxes.length ?? 0,
      ...(overwrite ? { overwrite: overwrite.scope.kind, overwritten: overwritten?.counts, snapshot: overwritten?.snapshot?.id } : {}),
      durationMs: Date.now() - started,
    },
    'Import breakdown (#1254)',
  );

  const counts = { destination: 'lift-records' as const, created, updated: 0, skipped, assigned };
  if (mode === 'dry-run') return { ...counts, ...(splitResult ? { split: splitResult } : {}) };
  const liftNames = await liftNamesFor(repos);
  return {
    ...counts,
    batchId,
    ...skippedDetailOf(buildSkippedDetail(plan.classified, ({ r }) => liftRecordLabel(r, liftNames))),
    // Created rows in this program only, as in liftRecordsHandler.commit: another program's
    // list wouldn't count the rest (#1273).
    lifts: liftsOf(plan.stretches.filter((s) => s.spec.program === program).flatMap((s) => s.creating)),
    ...(splitResult ? { split: splitResult } : {}),
  };
}

/**
 * Saves an Assign import's batches (#1254): `sourceProgram`'s first, then one per other program
 * it wrote to, grouped under the first, whose id it returns. Not best-effort: a batch is the only
 * way to undo these rows, so a failed save fails the request and its transaction writes nothing
 * (decision 17).
 */
async function saveBatchGroup(
  repos: Pick<RepositoryBundle, 'importBatch'>,
  userId: string,
  sourceProgram: string,
  batches: ReadonlyMap<string, BreakdownBatch>,
): Promise<string> {
  const groupId = randomUUID();
  const createdAt = new Date();
  const source = batches.get(sourceProgram);
  // `writeBreakdown` always gives the Source program a batch.
  if (!source) throw new Error(`No import batch for the Source program ${sourceProgram}`);
  await repos.importBatch.save({
    id: groupId,
    userId,
    program: sourceProgram,
    destination: 'lift-records',
    preImage: source.preImage,
    createdAt,
    macrocycles: source.macrocycles,
  });
  for (const [program, { preImage, macrocycles }] of batches) {
    if (program === sourceProgram) continue;
    await repos.importBatch.save({
      id: randomUUID(),
      userId,
      program,
      destination: 'lift-records',
      preImage,
      createdAt,
      groupId,
      macrocycles,
    });
  }
  return groupId;
}
