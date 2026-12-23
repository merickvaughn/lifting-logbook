import { Logger } from '@nestjs/common';
import { toIsoDate } from '@lifting-logbook/core';
import type { FocusBlock, FocusBudget, FocusDayState, StoredFocusBlock } from '@lifting-logbook/types';
import type { RepositoryBundle } from '../../ports/factory';
import type { FocusBlockPatch, IFocusRepository } from '../../ports/IFocusRepository';
import type { MacrocycleRow } from '../../ports/IMacrocycleRepository';

const logger = new Logger('FocusBlocks');

/** The repositories the end is looked up from. */
type MacrocycleReads = Pick<RepositoryBundle, 'macrocycle' | 'macrocycleScheduledWorkout' | 'workoutDateOverride' | 'workoutSkipOverride'>;

/**
 * A focus repository whose `macrocycle` blocks end on their macrocycle's last workout, looked up
 * on every read (#2672). The block's `macrocycleStart` names the macrocycle: the lifter's
 * macrocycle starting that day. Its end is the day of its last workout, as moved and less any
 * skipped, or the macrocycle's end date when it ended sooner. Until that macrocycle exists, while
 * it has no schedule, or when the lookup fails, the block keeps the end saved with it.
 *
 * Every block read goes through here, so each reader sees the same end. A read with no macrocycle
 * block costs nothing extra; one with any costs a macrocycle list and, for each macrocycle they
 * name, its schedule, moved days and skips, read together.
 */
export class MacrocycleEndFocusRepository implements IFocusRepository {
  constructor(
    /** The store it wraps. */
    readonly inner: IFocusRepository,
    private readonly reads: MacrocycleReads,
  ) {}

  async listBlocks(): Promise<StoredFocusBlock[]> {
    return this.withEnds(await this.inner.listBlocks());
  }

  async getBlock(id: string): Promise<StoredFocusBlock | null> {
    const block = await this.inner.getBlock(id);
    return block ? this.withEnd(block) : null;
  }

  async lockBlocks(ids: readonly string[]): Promise<StoredFocusBlock[]> {
    return this.withEnds(await this.inner.lockBlocks(ids));
  }

  async createBlock(block: FocusBlock): Promise<StoredFocusBlock> {
    return this.withEnd(await this.inner.createBlock(block));
  }

  createBlocksIfAbsent(blocks: readonly FocusBlock[]): Promise<void> {
    return this.inner.createBlocksIfAbsent(blocks);
  }

  async updateBlock(id: string, patch: FocusBlockPatch): Promise<StoredFocusBlock> {
    return this.withEnd(await this.inner.updateBlock(id, patch));
  }

  deleteBlock(id: string): Promise<void> {
    return this.inner.deleteBlock(id);
  }

  setPriorities(priorities: readonly { id: string; priority: number }[]): Promise<void> {
    return this.inner.setPriorities(priorities);
  }

  getBudget(): Promise<FocusBudget> {
    return this.inner.getBudget();
  }

  setBudget(budget: FocusBudget): Promise<FocusBudget> {
    return this.inner.setBudget(budget);
  }

  getDayState(program: string, macrocycleNum: number, workoutNum: number): Promise<FocusDayState | null> {
    return this.inner.getDayState(program, macrocycleNum, workoutNum);
  }

  getDayStatesForMacrocycle(program: string, macrocycleNum: number): Promise<Map<number, FocusDayState>> {
    return this.inner.getDayStatesForMacrocycle(program, macrocycleNum);
  }

  saveDayState(program: string, macrocycleNum: number, workoutNum: number, state: FocusDayState): Promise<FocusDayState> {
    return this.inner.saveDayState(program, macrocycleNum, workoutNum, state);
  }

  deleteDayStates(program: string, macrocycleNum: number, workoutNums: readonly number[]): Promise<void> {
    return this.inner.deleteDayStates(program, macrocycleNum, workoutNums);
  }

  private async withEnd(block: StoredFocusBlock): Promise<StoredFocusBlock> {
    return withResolvedEnd(block, await this.endsOf([block]));
  }

  /** The blocks, each `macrocycle` one ending on its macrocycle's last day where that is known. */
  private async withEnds(blocks: StoredFocusBlock[]): Promise<StoredFocusBlock[]> {
    const ends = await this.endsOf(blocks);
    return blocks.map((block) => withResolvedEnd(block, ends));
  }

  /** Each named macrocycle's last day, by `macrocycleStart`; empty when the lookup fails. */
  private async endsOf(blocks: readonly StoredFocusBlock[]): Promise<Map<string, string>> {
    const starts = new Set(blocks.flatMap((block) => (block.period === 'macrocycle' && block.macrocycleStart !== undefined ? [block.macrocycleStart] : [])));
    if (starts.size === 0) return new Map();
    try {
      const macrocycles = await this.reads.macrocycle.listAll();
      const ends = await Promise.all(
        [...starts].map(async (start) => {
          const named = macrocycleStarting(macrocycles, start);
          const end = named ? await this.lastDay(named) : null;
          return end === null ? [] : [[start, end] as const];
        }),
      );
      return new Map(ends.flat());
    } catch (err) {
      // The end is a refinement of the saved one, so a failed read leaves the saved end, not a
      // failed block read.
      logger.warn({ err }, 'Macrocycle read failed; macrocycle focus blocks keep their saved end (#2672)');
      return new Map();
    }
  }

  /** The day of the macrocycle's last workout, as moved and less skips, capped at its end date. */
  private async lastDay(macrocycle: MacrocycleRow): Promise<string | null> {
    const { program, macrocycleNum } = macrocycle;
    const [scheduled, moved, skipped] = await Promise.all([
      this.reads.macrocycleScheduledWorkout.getScheduledWorkouts(program, macrocycleNum),
      this.reads.workoutDateOverride.getOverridesForMacrocycle(program, macrocycleNum),
      this.reads.workoutSkipOverride.getSkipsForMacrocycle(program, macrocycleNum),
    ]);
    let last: string | null = null;
    for (const workout of scheduled) {
      if (skipped.has(workout.workoutNum)) continue;
      const day = toIsoDate(moved.get(workout.workoutNum) ?? workout.scheduledDate);
      // ISO dates compare correctly as strings.
      if (last === null || day > last) last = day;
    }
    if (last !== null && macrocycle.endDate !== null && toIsoDate(macrocycle.endDate) < last) last = toIsoDate(macrocycle.endDate);
    return last;
  }
}

/**
 * The lifter's macrocycle starting on `start`. Two start on one day only when the lifter switched
 * program that day, ending one and starting another: the one still running, else the one that
 * ended last, is the one set up then. Numbers count per program, so they can't decide it.
 */
function macrocycleStarting(macrocycles: readonly MacrocycleRow[], start: string): MacrocycleRow | undefined {
  const starting = macrocycles.filter((row) => toIsoDate(row.startDate) === start);
  return (
    starting.find((row) => row.endDate === null) ??
    starting.reduce<MacrocycleRow | undefined>(
      (latest, row) => (latest?.endDate && row.endDate && latest.endDate >= row.endDate ? latest : row),
      undefined,
    )
  );
}

function withResolvedEnd(block: StoredFocusBlock, ends: ReadonlyMap<string, string>): StoredFocusBlock {
  const end = block.period === 'macrocycle' && block.macrocycleStart !== undefined ? ends.get(block.macrocycleStart) : undefined;
  // A macrocycle that ended before the block started leaves it a single day, ended.
  return end === undefined ? block : { ...block, end: end < block.start ? block.start : end };
}

/** `bundle` with its focus repository reading `macrocycle` blocks' ends from their macrocycle. */
export function withMacrocycleFocusEnds(bundle: RepositoryBundle): RepositoryBundle {
  return { ...bundle, focus: new MacrocycleEndFocusRepository(bundle.focus, bundle) };
}
