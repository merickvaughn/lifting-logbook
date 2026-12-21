import type { FocusBlock, FocusPoolEntry, FocusTarget } from '@lifting-logbook/types';
import { blockRange, blockStatus, nextStart } from './dates';
import { focusModeFor } from './pool';

/**
 * The auto-roll successors that should exist but don't yet. The caller persists them,
 * idempotently on (series, start), and assigns their real ids: `id` here is a placeholder.
 *
 * A block rolls when it has started (active or ended), is set to auto-roll into a next
 * area, and nothing in its series runs on or after its successor's start date. Ended
 * blocks are included because status is derived from dates: a block that ended while
 * nobody loaded the app still owes its successor. So declining a successor means setting
 * the predecessor's `onEnd` to `'prompt'`, as the prototype's Cancel does — deleting the
 * successor alone would let it be created again.
 *
 * The successor keeps the block's settings, targets `nextArea`, starts the day after the
 * block ends, and prompts when it ends rather than rolling again. A `macrocycle` block rolls only
 * once it has ended, since its end follows its macrocycle, and its successor runs one month from
 * the day after (#2672). Rolling into the same target,
 * it copies the block's pool, so the lifts the lifter added, their styles and a 5/3/1 wave carry
 * on (#2580). Into a new one its pool comes from `poolFor`, since a new area needs new lifts. A
 * move to or from a strength quality also changes how the pool is used (`focusModeFor`).
 *
 * Under `percent_wave` progression a block is one wave, so its training maxes move by
 * `increment` into the successor (#1213): a successor lift the block also had keeps that
 * entry, with its max raised.
 */
export function expandRollovers(
  blocks: readonly FocusBlock[],
  today: string,
  poolFor: (target: FocusTarget) => FocusPoolEntry[],
  increment: number,
): FocusBlock[] {
  const successors: FocusBlock[] = [];
  for (const block of blocks) {
    if (block.onEnd !== 'autoroll' || block.nextArea === null) continue;
    const status = blockStatus(block, today);
    if (status === 'queued') continue;
    // A macrocycle block's end moves with its macrocycle, so its successor waits for that end to
    // pass rather than being placed after an end that may still change (#2672).
    if (block.period === 'macrocycle' && status !== 'ended') continue;
    const start = nextStart(block);
    // ISO dates compare correctly as strings.
    const covered = blocks.some((other) => other.series === block.series && blockRange(other).end >= start);
    if (covered) continue;
    // The same target again keeps the block's lifts and how each runs (#2580); a new one needs
    // new lifts.
    const sameTarget = block.nextArea === block.area;
    const pool = sameTarget ? block.pool : poolFor(block.nextArea);
    const mode = focusModeFor(block.nextArea, pool, block);
    // A macrocycle block's successor belongs to no macrocycle, so it runs a month (#2672).
    const { end: _end, macrocycleStart: _macrocycleStart, ...rest } = block;
    const length = block.period === 'macrocycle' ? ({ period: 'monthly', align: 'custom' } as const) : {};
    successors.push({
      ...rest,
      ...length,
      ...mode,
      id: `roll-${block.id}`,
      area: block.nextArea,
      start,
      onEnd: 'prompt',
      nextArea: null,
      pool: mode.progression === 'percent_wave' ? carriedPool(block, pool, increment) : pool,
    });
  }
  return successors;
}

/**
 * The pool with the training max of each lift `block` also had, raised by `increment`. A lift
 * running a program's style keeps its max, which rises by the style's own rule (#2540).
 */
function carriedPool(block: FocusBlock, pool: FocusPoolEntry[], increment: number): FocusPoolEntry[] {
  return pool.map((entry) => {
    const previous = block.pool.find((prior) => prior.lift === entry.lift);
    if (!previous) return entry;
    return previous.style === undefined ? { ...previous, trainingMax: previous.trainingMax + increment } : previous;
  });
}
