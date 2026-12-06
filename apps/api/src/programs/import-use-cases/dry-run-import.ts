import { ImportDryRunResponse, ImportKind } from '@lifting-logbook/types';
import { buildTrainingMaxPreview } from '@lifting-logbook/core';
import { RepositoryBundle } from '../../ports/factory';
import { IMPORT_HANDLERS } from '../import-handlers';
import { importBreakdown } from './breakdown-import';
import { CommitRows } from './import-rows';
import { ImportWriteInput, prepareImportWrite, previewCounts } from './import-write';

/**
 * `mode=dry-run` (#1123): the counts `mode=commit` would return for the same request, without
 * writing. It reads the request as the commit does, so the counts describe the same rows.
 */
export async function dryRunImport(repos: RepositoryBundle, input: ImportWriteInput): Promise<ImportDryRunResponse> {
  const prepared = await prepareImportWrite(repos, input);
  if (prepared.kind === 'breakdown') {
    return importBreakdown(repos, {
      mode: 'dry-run',
      program: input.program,
      table: input.table,
      choices: prepared.choices,
    });
  }
  return dryRunRows(repos, input.program, input.destination, prepared.rows);
}

/** The counts `commitRows` would return for these rows, without writing them (#1123). */
async function dryRunRows(
  repos: RepositoryBundle,
  program: string,
  destination: ImportKind,
  { rows, splitMaxes }: CommitRows,
): Promise<ImportDryRunResponse> {
  // The commit refuses a built-in or unowned program only when it writes; refuse it here too (#1160).
  if (destination === 'program-spec') await repos.liftingProgramSpec.assertWritable(program);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- Handler signatures are generic across four types; type narrowing from destination covers safety
  const preview = await IMPORT_HANDLERS[destination].preview(rows as any, program, repos);
  let split: ImportDryRunResponse['split'];
  if (splitMaxes.length > 0) {
    const existingMaxes = await repos.trainingMax.getTrainingMaxes(program);
    split = {
      destination: 'training-maxes',
      // Only counts leave this function, so the labels need no lift names.
      ...previewCounts(buildTrainingMaxPreview(splitMaxes, existingMaxes, new Map())),
    };
  }
  return {
    destination,
    ...previewCounts(preview),
    // Lift records only: the Preview step reads it here, so it follows Review's excludes and edits (#1223).
    ...(preview.changed !== undefined ? { changed: preview.changed } : {}),
    ...(split ? { split } : {}),
  };
}
