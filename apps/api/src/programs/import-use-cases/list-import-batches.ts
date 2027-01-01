import { ImportBatchSummary, TrainingMaxImportBatchSummary } from '@lifting-logbook/types';
import { RepositoryBundle } from '../../ports/factory';
import { touchedMacrocycleNums } from './batch-macrocycles';

/**
 * The lifter's lift-records imports that touched this program's past macrocycles, newest first,
 * so an import can be undone from the past-macrocycles list once the wizard is gone (#1257). One
 * through the Assign step that wrote to several programs is named by its Source program's batch,
 * which undoes it as a whole.
 */
export async function listLiftRecordImportBatches(repos: RepositoryBundle, program: string): Promise<ImportBatchSummary[]> {
  const [batches, rows] = await Promise.all([
    repos.importBatch.listSummaries(program, 'lift-records'),
    repos.macrocycle.list(program),
  ]);
  return batches.flatMap((batch) => {
    const nums = touchedMacrocycleNums(batch.createdNums, batch.macrocycles, rows);
    // The rows undo can remove or read again: a `live` macrocycle keeps what it holds.
    // A run the import continued as current (#1180) goes with it, though it's `live`.
    const continuedId = batch.macrocycles?.continued?.id;
    const macrocycleIds = rows
      .filter((m) => ((m.origin === 'imported' || m.origin === 'legacy') && nums.has(m.macrocycleNum)) || m.id === continuedId)
      .map((m) => m.id);
    // An overwrite stays listed, since undoing it restores what it replaced (#1182).
    if (macrocycleIds.length === 0 && !batch.macrocycles?.overwrite) return [];
    // A Source batch that's gone leaves its part to be undone on its own, as undo does.
    const source = batch.source ?? batch;
    return [{ id: source.id, program: source.program, createdAt: source.createdAt.toISOString(), macrocycleIds }];
  });
}

/** The program's training-maxes imports, newest first, so one can be undone once the wizard is gone (#1405). */
export async function listTrainingMaxImportBatches(
  repos: RepositoryBundle,
  program: string,
): Promise<TrainingMaxImportBatchSummary[]> {
  const batches = await repos.importBatch.listSummaries(program, 'training-maxes');
  return batches.map((b) => ({ id: b.id, program: b.program, createdAt: b.createdAt.toISOString(), lifts: b.lifts }));
}
