// Saving one answer to Finish workout's training-max question (#1580, #1719), all or nothing, for
// any app's max-reset dialog (#3265). The mobile non-cycle screen uses it first; the ordering is the
// web MaxResetDialog's.
import type { MaxResetRow } from './workoutLogger/types';

/** The writes and read one answer makes, as the app's client makes them. */
export interface MaxResetAnswerPort {
  /** Sets or clears one logged set's `holdsMax`. */
  hold(recordId: string, holdsMax: boolean): Promise<unknown>;
  /** Writes the row's proposed max. Throw {@link MaxWriteRefused} when the API refused it outright. */
  writeMax(): Promise<unknown>;
  /** The row's max as stored now, for a write that reported failure; undefined when there's none. */
  readMax(): Promise<number | undefined>;
}

/** A max write the API refused, so the max is known not to have moved and needs no read-back. */
export class MaxWriteRefused extends Error {}

export type MaxResetAnswerResult =
  | { saved: true }
  | {
      saved: false;
      failed: 'hold' | 'writeMax';
      error: unknown;
      /**
       * Sets this answer held and couldn't release: they stay out of the end of the macrocycle's
       * reading until the answer is tried again, which holds them all and finishes it.
       */
      stillHeld: string[];
    };

/**
 * Saves one row's answer: holds its sets (`holdsMax`) so the end of the macrocycle doesn't read them
 * again, then, on Yes (`accept`), writes the proposed max. The sets are held first: a max written over
 * sets still read at the macrocycle's end could move twice.
 *
 * All or nothing. If a hold fails, the holds this answer made are released. If the max write fails,
 * the max is read back first, since a write that reported failure may still have landed: one that
 * reads as written is a saved answer, and releasing its holds would let the sets move the max again.
 * Otherwise the holds are released. A release that fails is returned in `stillHeld`, so the app can
 * say so; trying the answer again holds every set and completes it.
 */
export async function answerMaxReset(
  row: Pick<MaxResetRow, 'recordIds' | 'proposedMax'>,
  accept: boolean,
  port: MaxResetAnswerPort,
): Promise<MaxResetAnswerResult> {
  /** Releases `recordIds`, returning the ones still held. */
  const release = async (recordIds: readonly string[]) => {
    const undone = await Promise.allSettled(recordIds.map((id) => port.hold(id, false)));
    return recordIds.filter((_, i) => undone[i]?.status === 'rejected');
  };
  const held = await Promise.allSettled(row.recordIds.map((id) => port.hold(id, true)));
  const holds = row.recordIds.filter((_, i) => held[i]?.status === 'fulfilled');
  const failed = held.find((r): r is PromiseRejectedResult => r.status === 'rejected');
  if (failed) return { saved: false, failed: 'hold', error: failed.reason, stillHeld: await release(holds) };
  if (!accept) return { saved: true };
  try {
    await port.writeMax();
    return { saved: true };
  } catch (err) {
    if (!(err instanceof MaxWriteRefused) && (await maxReadsAs(port, row.proposedMax))) return { saved: true };
    return { saved: false, failed: 'writeMax', error: err, stillHeld: await release(holds) };
  }
}

/** Whether the max reads `proposedMax` now; a failed read counts as no. */
async function maxReadsAs(port: MaxResetAnswerPort, proposedMax: number): Promise<boolean> {
  try {
    return (await port.readMax()) === proposedMax;
  } catch {
    return false;
  }
}
