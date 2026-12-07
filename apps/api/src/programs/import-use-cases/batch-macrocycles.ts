import { BatchMacrocycles } from '../../ports/IImportBatchRepository';
import { MacrocycleRow } from '../../ports/IMacrocycleRepository';

/**
 * The numbers of `rows`, its program's macrocycles, that a lift-records batch touched: those it
 * created or extended, and `createdNums`, the numbers of its created sets and `legacy` rows
 * (`preImageKeyNumber`), which is all a batch from before #1255 records. Undo and the batch list
 * both read it.
 */
export function touchedMacrocycleNums(
  createdNums: readonly number[],
  macrocycles: BatchMacrocycles | null | undefined,
  rows: readonly MacrocycleRow[],
): Set<number> {
  const nums = new Set(createdNums);
  const recorded = new Set([...(macrocycles?.created ?? []), ...(macrocycles?.extended ?? [])]);
  for (const m of rows) if (recorded.has(m.id)) nums.add(m.macrocycleNum);
  return nums;
}
