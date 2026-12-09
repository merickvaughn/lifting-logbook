import { randomUUID } from 'crypto';
import { ProgramDayGroup } from '@lifting-logbook/types';
import { CreateProgramDayGroupInput, IProgramDayGroupRepository } from '../../ports/IProgramDayGroupRepository';
import { ProgramDayGroupNotFoundError } from '../../ports/errors';

export class InMemoryProgramDayGroupRepository implements IProgramDayGroupRepository {
  // Insertion-ordered, which is the order the groups were made.
  private readonly store = new Map<string, ProgramDayGroup>();

  constructor(private readonly userId: string) {}

  async list(program: string): Promise<ProgramDayGroup[]> {
    return [...this.store.values()].filter((g) => g.program === program).map(copy);
  }

  /** Every program's groups, as the export reads them (not part of the port). */
  all(): ProgramDayGroup[] {
    return [...this.store.values()].map(copy);
  }

  async create(input: CreateProgramDayGroupInput): Promise<ProgramDayGroup> {
    const group: ProgramDayGroup = {
      id: randomUUID(),
      userId: this.userId,
      program: input.program,
      offset: input.offset,
      lifts: input.lifts.map((lift) => ({ ...lift })),
      createdAt: new Date(),
    };
    this.store.set(group.id, group);
    return copy(group);
  }

  async delete(program: string, id: string): Promise<void> {
    if (this.store.get(id)?.program !== program) throw new ProgramDayGroupNotFoundError(id);
    this.store.delete(id);
  }
}

function copy(group: ProgramDayGroup): ProgramDayGroup {
  return { ...group, lifts: group.lifts.map((lift) => ({ ...lift })) };
}
