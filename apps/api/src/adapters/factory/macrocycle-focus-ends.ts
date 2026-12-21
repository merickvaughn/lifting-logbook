import { toIsoDate } from '@lifting-logbook/core';
import type { FocusBlock, FocusBudget, FocusDayState, StoredFocusBlock } from '@lifting-logbook/types';
import type { RepositoryBundle } from '../../ports/factory';
import type { FocusBlockPatch, IFocusRepository } from '../../ports/IFocusRepository';
import type { IMacrocycleRepository } from '../../ports/IMacrocycleRepository';
import type { IMacrocycleScheduledWorkoutRepository } from '../../ports/IMacrocycleScheduledWorkoutRepository';

/**
 * A focus repository whose `macrocycle` blocks end on their macrocycle's last workout, looked up
 * on every read (#2672). The block's `macrocycleStart` names the macrocycle: the lifter's
 * macrocycle starting that day. Its end is the last scheduled workout, or the macrocycle's end
 * date when it ended sooner. Until that macrocycle exists, or while it has no schedule, the block
 * keeps the end saved with it.
 *
 * Every block read goes through here, so each reader sees the same end. A read with no macrocycle
 * block costs nothing extra; one with any costs a macrocycle list and one schedule read per
 * macrocycle they name.
 */
export class MacrocycleEndFocusRepository implements IFocusRepository {
  constructor(
    /** The store it wraps; the in-memory bundle's store discovery looks through to it. */
    readonly inner: IFocusRepository,
    private readonly macrocycle: Pick<IMacrocycleRepository, 'listAll'>,
    private readonly scheduled: Pick<IMacrocycleScheduledWorkoutRepository, 'getScheduledWorkouts'>,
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

  private async withEnd(block: StoredFocusBlock): Promise<StoredFocusBlock> {
    const [resolved] = await this.withEnds([block]);
    return resolved ?? block;
  }

  /** The blocks, each `macrocycle` one ending on its macrocycle's last day where that is known. */
  private async withEnds(blocks: StoredFocusBlock[]): Promise<StoredFocusBlock[]> {
    const starts = new Set(
      blocks.flatMap((block) =>
        block.period === 'macrocycle' && block.macrocycleStart !== undefined ? [block.macrocycleStart] : [],
      ),
    );
    if (starts.size === 0) return blocks;
    const macrocycles = await this.macrocycle.listAll();
    const ends = new Map<string, string>();
    for (const start of starts) {
      // One macrocycle runs at a time, so one starts on a given day; the newest wins if not.
      const named = macrocycles
        .filter((row) => toIsoDate(row.startDate) === start)
        .reduce<(typeof macrocycles)[number] | undefined>(
          (newest, row) => (newest && newest.macrocycleNum > row.macrocycleNum ? newest : row),
          undefined,
        );
      if (!named) continue;
      const workouts = await this.scheduled.getScheduledWorkouts(named.program, named.macrocycleNum);
      // ISO dates compare correctly as strings.
      let last = workouts.reduce<string | null>((max, w) => {
        const day = toIsoDate(w.scheduledDate);
        return max === null || day > max ? day : max;
      }, null);
      if (last === null) continue;
      if (named.endDate !== null && toIsoDate(named.endDate) < last) last = toIsoDate(named.endDate);
      ends.set(start, last);
    }
    return blocks.map((block) => {
      const end = block.period === 'macrocycle' && block.macrocycleStart !== undefined ? ends.get(block.macrocycleStart) : undefined;
      // A macrocycle that ended before the block started leaves it a single day, ended.
      return end === undefined ? block : { ...block, end: end < block.start ? block.start : end };
    });
  }
}

/** `bundle` with its focus repository reading `macrocycle` blocks' ends from their macrocycle. */
export function withMacrocycleFocusEnds(bundle: RepositoryBundle): RepositoryBundle {
  return {
    ...bundle,
    focus: new MacrocycleEndFocusRepository(bundle.focus, bundle.macrocycle, bundle.macrocycleScheduledWorkout),
  };
}
