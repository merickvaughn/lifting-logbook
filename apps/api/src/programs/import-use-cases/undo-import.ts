import type { ImportUndoResponse } from '@lifting-logbook/types';
import { NON_CYCLE_PROGRAM } from '@lifting-logbook/types/values';
import {
  BUILT_IN_KNOWN_PROGRAMS,
  KnownProgram,
  TrainingMax,
  programSpecNaturalKey,
  singletonGroups,
  type PreImageEntry,
} from '@lifting-logbook/core';
import { RepositoryBundle } from '../../ports/factory';
import { preImageKeyNumber } from '../../ports/IImportBatchRepository';
import { MacrocycleRow } from '../../ports/IMacrocycleRepository';
import { StoredSnapshot } from '../../ports/IDataSnapshotRepository';
import { InvalidRequestError, RecordNotFoundError } from '../../ports/errors';
import { complexIdsInUse, complexUndoBlocker } from '../complex-import';
import { savedGroupUndoBlocker } from '../saved-group-import';
import { dayGroupUndoBlocker } from '../day-group-import';
import { undoEquipmentImport } from '../equipment-import';
import { customLiftIdsInUse, customLiftUndoBlocker } from '../custom-lift-import';
import { assignImportDate } from '../import-assign';
import { recomputeMacrocycles, releaseStatusChoices } from '../import-stored';
import {
  ContinuedUndoRefusedError,
  continuedRunToUndo,
  recreateRemovedLive,
  releaseContinuedRun,
  restoreAroundContinuedRun,
} from '../import-continue';
import {
  lockForAssignedImport,
  lockForImport,
  removeEmptyLegacyRows,
  splitLegacyRowKeys,
  splitNonCycleKeys,
} from '../macrocycle-history.util';
import { clearEmptiedWorkoutsEnd } from '../import-handlers';
import { renumberProgram } from '../macrocycle-renumbering';
import { OverwriteUndoRefusedError, overwriteToUndo, restoreOverwrite } from '../import-overwrite';
import { touchedMacrocycleNums } from './batch-macrocycles';
import { importLogger as logger } from './import-logger';

export interface UndoImportInput {
  program: string;
  batchId: string;
  /** Whose batch it is. */
  userId: string;
  /** The lifter's day, `YYYY-MM-DD`, as the commit takes it, for the statuses undo reads again (#1255). */
  today: string | undefined;
}

/**
 * Undoes an import batch: deletes what it created and restores what it updated, skipping and
 * flagging what's changed since. A lift-records batch takes its whole group, the macrocycles it
 * touched and what it replaced with it (#1254, #1255, #1182).
 */
export async function undoImport(
  repos: RepositoryBundle,
  { program, batchId, userId, today }: UndoImportInput,
): Promise<ImportUndoResponse> {
  const started = Date.now();
  const batch = await repos.importBatch.findById(batchId, userId);
  if (!batch || batch.program !== program) {
    throw new RecordNotFoundError(`Import batch ${batchId} not found`, { code: 'import-batch-not-found' });
  }
  // A grouped batch is undone with its Source batch. One whose Source batch is gone (undone by
  // an API from before #1254, which knew no groups) is undone on its own.
  if (batch.groupId && (await repos.importBatch.findById(batch.groupId, userId))) {
    throw new InvalidRequestError(`Import batch ${batchId} is part of import ${batch.groupId}. Undo that one.`);
  }

  let restored = 0;
  // How many of `restored` the undo deleted because the import created them (#3460).
  let removedRows = 0;
  let skipped = 0;
  const flagged: Array<{ key: string; reason: string }> = [];
  let specRowsDeleted = false;

  const undoTrainingMaxes = async (entries: Array<[string, PreImageEntry]>, maxesProgram = program) => {
    if (entries.length === 0) return;
    // One read for every entry, rather than one per key.
    const allMaxes = await repos.trainingMax.getTrainingMaxes(maxesProgram);
    for (const [lift, entry] of entries) {
      const reason = await undoTrainingMax(repos, maxesProgram, allMaxes, lift, entry);
      if (reason === null) {
        restored++;
        if (entry.kind === 'created') removedRows++;
      } else {
        skipped++;
        flagged.push({ key: lift, reason });
      }
    }
  };

  // Hoist destination-specific reads before the loop to avoid N+1 per-key round-trips
  const allGoals = batch.destination === 'strength-goals'
    ? await repos.strengthGoal.getGoals(program)
    : [];
  // The account's own only: an import never creates a built-in complex (#1818).
  const allComplexes = batch.destination === 'complexes' ? await repos.barbellComplex.list() : [];
  const allCustomLifts = batch.destination === 'custom-lifts' ? await repos.customLift.list() : [];
  const allSavedGroups = batch.destination === 'groups' ? await repos.savedGroup.list() : [];
  const allDayGroups = batch.destination === 'day-groups' ? await repos.programDayGroup.list(program) : [];
  // Which of the lifts or complexes it created the account's data now names, read once (#1531, #1547).
  const createdInUse =
    batch.destination === 'custom-lifts'
      ? customLiftIdsInUse(await repos.userDataExport.readAll(), Object.keys(batch.preImage))
      : batch.destination === 'complexes'
        ? complexIdsInUse(await repos.userDataExport.readAll(), Object.keys(batch.preImage))
        : new Set<string>();

  if (batch.destination === 'lift-records') {
    const asOf = assignImportDate(today);
    // The undo removes macrocycle rows, so it holds the lock exclusively, as the import did. An
    // overwrite's undo restores its backup too, so it also takes the import lock, as a restore
    // does (#1182).
    if (batch.macrocycles?.overwrite) await lockForAssignedImport(repos);
    else await lockForImport(repos, 'undo');
    // Read again under the lock: an undo of the same import that held it first has deleted the
    // batch, and its keys predate that undo's renumbering (#1257).
    const current = await repos.importBatch.findById(batchId, userId);
    if (!current) throw new RecordNotFoundError(`Import batch ${batchId} not found`, { code: 'import-batch-not-found' });
    // What an overwrite replaced comes back once its rows are gone, so undo is refused, before
    // anything changes, when that can't happen (#1182).
    const overwriteOf = current.macrocycles?.overwrite;
    let replaced: StoredSnapshot | null = null;
    if (overwriteOf) {
      try {
        replaced = await overwriteToUndo(repos, current, overwriteOf.snapshotId, new Date());
      } catch (err) {
        if (err instanceof OverwriteUndoRefusedError) {
          logger.warn({ reason: err.reason }, 'Import undo refused: overwrite (#1182)');
        }
        throw err;
      }
    }
    const notFound = (missing: number) => {
      if (missing <= 0) return;
      skipped += missing;
      flagged.push({ key: '*', reason: `${missing} row(s) not found (already deleted?)` });
    };
    const deleteCreated = async (from: string, keys: string[]) => {
      if (keys.length === 0) return;
      const deleted = await repos.liftRecord.deleteLiftRecordsByNaturalKeys(from, keys);
      restored += deleted;
      removedRows += deleted;
      notFound(keys.length - deleted);
    };
    // An import through the Assign step saved one batch per program it wrote to, grouped under
    // this one (#1254). Each one's keys are read under its own program.
    const parts = [current, ...(await repos.importBatch.listGroup(current.id))];
    // A run the import continued as current (#1180) is checked before anything changes: undo is
    // refused once another macrocycle is current or the run is gone.
    const continuedRuns = new Map<string, MacrocycleRow>();
    for (const part of parts) {
      const continued = part.macrocycles?.continued;
      if (!continued) continue;
      try {
        continuedRuns.set(part.id, await continuedRunToUndo(repos, part.id, part.program, continued));
      } catch (err) {
        if (err instanceof ContinuedUndoRefusedError) {
          logger.warn({ parts: parts.length, reason: err.reason }, 'Import undo refused: continued run (#1180)');
        }
        throw err;
      }
    }
    let movedToNonCycle = 0;
    // Every part's rows go, and its emptied macrocycles with them, before any macrocycle left is
    // read again: what follows a macrocycle can be one another part is about to remove (#1255).
    const touched: Array<{ program: string; nums: number[]; ids: string[] }> = [];
    for (const part of parts) {
      // A 1RM split's training maxes share this batch, keyed by lift id (#1148). Every set and
      // `legacy` row key starts with a macrocycle number, and a lift id (a kebab-case name or a
      // custom lift's UUID) never does.
      // A non-cycle set's key, `non-cycle:<natural key>`, holds no number either, so it's
      // split off first: it's neither a training max nor a set of `program` (#1184).
      const { nonCycleKeys, otherKeys } = splitNonCycleKeys(Object.keys(part.preImage));
      const kept = new Set(otherKeys);
      const entries = Object.entries(part.preImage).filter(([k]) => kept.has(k));
      await undoTrainingMaxes(
        entries.filter(([k]) => preImageKeyNumber(k) === null),
        part.program,
      );
      // Collect all created keys and delete in a single query to avoid N+1 round-trips
      const created = entries
        .filter(([k, entry]) => preImageKeyNumber(k) !== null && entry.kind === 'created')
        .map(([k]) => k);
      let { setKeys: createdKeys } = splitLegacyRowKeys(created);
      // Read by number before anything is renumbered.
      const rows = await repos.macrocycle.list(part.program);
      const nums = touchedMacrocycleNums(created.flatMap((k) => preImageKeyNumber(k) ?? []), part.macrocycles, rows);
      // Only `imported` macrocycles are read again: a `live` or `legacy` row keeps what it holds.
      const ids = new Set(rows.filter((m) => m.origin === 'imported' && nums.has(m.macrocycleNum)).map((m) => m.id));
      // The statuses the batch chose are released before anything is read again.
      await releaseStatusChoices(repos, part, part.macrocycles?.chosen ?? [], new Map(rows.map((m) => [m.id, m])));
      // Every set key the batch created, including those a continued run's release takes (#2850).
      const createdSetKeys = createdKeys;
      const continuedRun = continuedRuns.get(part.id);
      if (continuedRun) {
        const released = await releaseContinuedRun(repos, part.program, continuedRun, createdKeys);
        createdKeys = released.keysLeft;
        restored += released.removed;
        removedRows += released.removed;
        notFound(released.missing);
        movedToNonCycle += released.moved;
      }
      await deleteCreated(part.program, createdKeys);
      // A workout the undo emptied forgets the end mark the import gave it (#2850).
      await clearEmptiedWorkoutsEnd(repos, part.program, createdSetKeys);
      // The non-cycle macrocycle's row stays, as it does when its workouts are deleted.
      await deleteCreated(NON_CYCLE_PROGRAM, nonCycleKeys);
      // The batch goes first, so the renumbering below doesn't rewrite the keys of a batch about
      // to be deleted.
      await repos.importBatch.deleteById(part.id, userId);
      touched.push({ program: part.program, nums: [...nums], ids: [...ids] });
    }
    // A `legacy` or `imported` macrocycle left with no sets goes (ADR-042): one the import
    // created, or one its sets joined.
    let removed = 0;
    for (const { program: p, nums } of touched) removed += await removeEmptyLegacyRows(repos, p, nums);
    // The `imported` macrocycles left are recomputed from the sets on them, which a later import
    // may have added to, rather than restored (#1255, decision 14).
    const ids = touched.flatMap((t) => t.ids);
    // Read once, and only when something needs it.
    let knownProgramsRead: Promise<KnownProgram[]> | undefined;
    const knownPrograms = () => {
      knownProgramsRead ??= repos.customProgram.listKnownPrograms().then((custom) => [...BUILT_IN_KNOWN_PROGRAMS, ...custom]);
      return knownProgramsRead;
    };
    const recomputed = ids.length > 0 ? await recomputeMacrocycles(repos, ids, await knownPrograms(), asOf) : 0;
    // An empty live macrocycle a continue removed comes back first, so it's numbered by date (#1354).
    for (const part of parts) {
      const removedLive = part.macrocycles?.continued?.removed;
      if (removedLive && continuedRuns.has(part.id)) await recreateRemovedLive(repos, part.program, removedLive);
    }
    // And the numbers close up.
    for (const { program: p } of touched) await renumberProgram(repos, p);
    // Then what continuing changed around the run is put back, the ended macrocycle read by id.
    for (const part of parts) {
      const continued = part.macrocycles?.continued;
      if (continued && continuedRuns.has(part.id)) {
        flagged.push(...(await restoreAroundContinuedRun(repos, part.program, continued)));
      }
    }
    // Last, what the import replaced, onto what its undo left (#1182).
    const putBack = replaced ? await restoreOverwrite(repos, replaced, { programs: await knownPrograms(), asOf }) : null;
    if (putBack) restored += putBack.liftRecords;
    // Counts only: dates and statuses are the lifter's data.
    logger.log(
      {
        parts: parts.length,
        macrocyclesRecomputed: recomputed,
        macrocyclesRemoved: removed,
        continuedRunsUndone: continuedRuns.size,
        movedToNonCycle,
        ...(putBack && replaced ? { overwriteRestored: putBack, snapshot: replaced.id } : {}),
        durationMs: Date.now() - started,
      },
      'Import undo recomputed its macrocycles (#1255)',
    );
  } else if (batch.destination === 'training-maxes') {
    await undoTrainingMaxes(Object.entries(batch.preImage));
    await repos.importBatch.deleteById(batchId, userId);
  } else {
    for (const [key, entry] of Object.entries(batch.preImage)) {
      if (batch.destination === 'strength-goals') {
        const lift = key;
        const current = allGoals.find((g) => g.lift === lift);
        const wrote = entry.wrote as Record<string, unknown>;

        if (!current) {
          skipped++;
          flagged.push({ key, reason: 'strength goal no longer exists' });
          continue;
        }
        if (
          current.goalType !== wrote['goalType'] ||
          current.target !== wrote['target'] ||
          current.unit !== wrote['unit'] ||
          current.ratio !== wrote['ratio']
        ) {
          skipped++;
          flagged.push({ key, reason: 'goal modified after import' });
          continue;
        }

        if (entry.kind === 'created') {
          await repos.strengthGoal.deleteGoal(program, lift);
          restored++;
          removedRows++;
        } else if (entry.kind === 'updated') {
          const before = entry.before as Record<string, unknown>;
          const goalTarget = before['target'];
          const goalRatio = before['ratio'];
          await repos.strengthGoal.upsertGoal(program, {
            lift,
            goalType: before['goalType'] as 'absolute' | 'relative',
            ...(goalTarget !== undefined ? { target: goalTarget as number } : {}),
            unit: before['unit'] as 'lbs' | 'kg',
            ...(goalRatio !== undefined ? { ratio: goalRatio as number } : {}),
            updatedAt: new Date(),
          });
          restored++;
        }
      } else if (batch.destination === 'program-spec') {
        if (entry.kind === 'created') {
          await repos.liftingProgramSpec.deleteSpecRows(program, [key]);
          restored++;
          removedRows++;
          specRowsDeleted = true;
        } else {
          // Program-spec `updated` rows cannot be auto-undone: `comparable` captures
          // only the serialized mutable fields, not the full prior row shape needed to
          // reconstruct the previous spec. Flag so the caller knows undo was partial.
          flagged.push({ key, reason: 'program-spec row updates cannot be undone automatically' });
          skipped++;
        }
      } else if (batch.destination === 'equipment') {
        const reason = await undoEquipmentImport(repos, entry);
        if (reason === null) {
          restored++;
        } else {
          skipped++;
          flagged.push({ key, reason });
        }
      } else if (
        batch.destination === 'complexes' ||
        batch.destination === 'custom-lifts' ||
        batch.destination === 'groups' ||
        batch.destination === 'day-groups'
      ) {
        // These imports only create, keyed by the new record's id (#1514, #1531, #1742, #1845), and
        // undo deletes each one unless it says why to keep it.
        const reason =
          batch.destination === 'complexes'
            ? complexUndoBlocker(key, entry.wrote, allComplexes, createdInUse)
            : batch.destination === 'groups'
              ? savedGroupUndoBlocker(key, entry.wrote, allSavedGroups)
              : batch.destination === 'day-groups'
                ? dayGroupUndoBlocker(key, allDayGroups)
                : customLiftUndoBlocker(key, entry.wrote, allCustomLifts, createdInUse);
        if (reason !== undefined) {
          skipped++;
          flagged.push({ key, reason });
        } else {
          if (batch.destination === 'complexes') {
            await repos.barbellComplex.delete(key);
          } else if (batch.destination === 'groups') {
            await repos.savedGroup.delete(key);
          } else if (batch.destination === 'day-groups') {
            await repos.programDayGroup.delete(program, key);
          } else {
            await repos.customLift.delete(key);
            // As deleting it in Settings does: no alias is left meaning a lift that's gone (#1574).
            await repos.liftAlias.deleteFor({ liftId: key });
          }
          restored++;
          removedRows++;
        }
      }
    }
    // A deleted row can leave a row it was grouped with alone in its group (#1739), which the
    // program's API refuses. Undo doesn't regroup a row it didn't create, so each is flagged, as
    // an updated row is, for the lifter to fix in the program.
    if (specRowsDeleted) {
      const rows = await repos.liftingProgramSpec.getProgramSpec(program);
      for (const { index, message } of singletonGroups(rows)) {
        const row = rows[index];
        if (!row) continue;
        flagged.push({
          key: programSpecNaturalKey(row),
          reason: `${message} Undo deleted the rows grouped with it: edit the program to group it again or clear its group.`,
        });
      }
    }
    // Delete the batch record now that undo has been applied.
    await repos.importBatch.deleteById(batchId, userId);
  }

  return { batchId, restored, removed: removedRows, skipped, flagged };
}

/**
 * Reverses one training max an import wrote: deletes a created one, or restores an updated
 * one's prior weight. Returns why it was skipped, or null once undone.
 */
async function undoTrainingMax(
  repos: RepositoryBundle,
  program: string,
  allMaxes: TrainingMax[],
  lift: string,
  entry: PreImageEntry,
): Promise<string | null> {
  const current = allMaxes.find((m) => m.lift === lift);
  const wrote = entry.wrote as { weight: number };
  if (!current) return 'training max no longer exists';
  if (current.weight !== wrote.weight) {
    return `weight modified after import (expected ${wrote.weight}, found ${current.weight})`;
  }
  if (entry.kind === 'created') {
    await repos.trainingMax.deleteTrainingMaxes(program, [lift]);
  } else {
    const before = entry.before as { weight: number; dateUpdated: string };
    await repos.trainingMax.saveTrainingMaxes(program, [
      { lift: current.lift, weight: before.weight, dateUpdated: new Date(before.dateUpdated) },
    ]);
  }
  return null;
}
