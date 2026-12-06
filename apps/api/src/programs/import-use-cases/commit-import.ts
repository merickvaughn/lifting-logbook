import { ImportCommitResponse, ImportKind } from '@lifting-logbook/types';
import { buildTrainingMaxPreImage } from '@lifting-logbook/core';
import { randomUUID } from 'crypto';
import { RepositoryBundle } from '../../ports/factory';
import { IMPORT_HANDLERS } from '../import-handlers';
import { liftAliasesToSave } from '../../lifts/lift-alias.util';
import { importBreakdown } from './breakdown-import';
import { CommitRows } from './import-rows';
import { ImportWriteInput, prepareImportWrite } from './import-write';
import { importLogger as logger } from './import-logger';

export interface CommitImportInput extends ImportWriteInput {
  /** Whose batch the commit saves, which undo reads. */
  userId: string;
  /** The aliases Review's Remember ticks asked for (#1574), spelling to lift id. Saved once the rows are. */
  rememberLifts: Record<string, string>;
}

/**
 * `mode=commit` (#477): re-parses the file with Review's choices and writes it idempotently,
 * saving the batch undo reads. With an Assign breakdown it writes the lifter's grouping (#1254).
 */
export async function commitImport(repos: RepositoryBundle, input: CommitImportInput): Promise<ImportCommitResponse> {
  const prepared = await prepareImportWrite(repos, input);
  const result =
    prepared.kind === 'breakdown'
      ? await importBreakdown(repos, {
          mode: 'commit',
          program: input.program,
          table: input.table,
          userId: input.userId,
          choices: prepared.choices,
        })
      : await commitRows(repos, input.program, input.destination, prepared.rows, input.userId);
  await rememberLifts(repos, input.rememberLifts);
  return result;
}

/** Writes the rows `resolveImportRows` produced. */
async function commitRows(
  repos: RepositoryBundle,
  program: string,
  destination: ImportKind,
  { rows, splitMaxes }: CommitRows,
  userId: string,
): Promise<ImportCommitResponse> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- Handler signatures are generic across four types; type narrowing from destination covers safety
  const { preImage, ...commitCounts } = await IMPORT_HANDLERS[destination].commit(rows as any, program, repos);

  // Phase 3: 1RM split for lift-records — commit the TM partition after lift-records
  let splitResult: ImportCommitResponse['split'] | undefined;
  if (splitMaxes.length > 0) {
    const existingMaxes = await repos.trainingMax.getTrainingMaxes(program);
    const tmResult = await repos.trainingMax.importTrainingMaxes(program, splitMaxes);
    const tmPreImage = buildTrainingMaxPreImage(splitMaxes, existingMaxes);
    Object.assign(preImage, tmPreImage);
    splitResult = { destination: 'training-maxes', ...tmResult };
  }

  // The batch undo reads. A failed save fails the commit (#1288): it runs in the request's RLS
  // transaction, which a failed statement aborts, so carrying on would report rows the commit
  // then rolls back.
  const batchId = randomUUID();
  await repos.importBatch.save({ id: batchId, userId, program, destination, preImage, createdAt: new Date() });

  return {
    destination,
    ...commitCounts,
    batchId,
    ...(splitResult ? { split: splitResult } : {}),
  };
}

/** Saves the aliases a commit's Remember ticks asked for (#1574). Logs a count, never a name. */
async function rememberLifts(repos: RepositoryBundle, requested: Record<string, string>): Promise<void> {
  if (Object.keys(requested).length === 0) return;
  const aliases = liftAliasesToSave(requested, await repos.customLift.list());
  await repos.liftAlias.save(aliases);
  // Counts only, never a spelling. `skipped` makes a tick that saved nothing visible.
  const skipped = Object.keys(requested).length - aliases.length;
  logger.log({ aliases: aliases.length, skipped }, 'Import remembered lift aliases (#1574)');
}
