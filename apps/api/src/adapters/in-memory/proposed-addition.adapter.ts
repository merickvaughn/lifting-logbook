import { randomUUID } from 'crypto';
import { ProposedAddition } from '@lifting-logbook/types';
import {
  CreateProposedAdditionInput,
  IProposedAdditionRepository,
  UpdateProposedAdditionPatch,
} from '../../ports/IProposedAdditionRepository';
import { ProposedAdditionNotFoundError } from '../../ports/errors';

/**
 * In-memory proposed additions (#2853). `programExists` is the user's custom-program store's check,
 * so an entry whose program was deleted reads with no program and no day, as Prisma's
 * `ON DELETE SET NULL` and the repository's read leave it.
 */
export class InMemoryProposedAdditionRepository implements IProposedAdditionRepository {
  private readonly store = new Map<string, ProposedAddition>();

  constructor(
    private readonly userId: string,
    private readonly programExists: (id: string) => Promise<boolean>,
  ) {}

  async list(): Promise<ProposedAddition[]> {
    const entries = [...this.store.values()].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
    return Promise.all(entries.map((entry) => this.read(entry)));
  }

  async create(input: CreateProposedAdditionInput): Promise<ProposedAddition> {
    const now = new Date();
    const entry: ProposedAddition = { id: randomUUID(), userId: this.userId, ...input, createdAt: now, updatedAt: now };
    this.store.set(entry.id, entry);
    return this.read(entry);
  }

  async update(id: string, patch: UpdateProposedAdditionPatch): Promise<ProposedAddition> {
    const existing = this.store.get(id);
    if (!existing) throw new ProposedAdditionNotFoundError(id);
    const updated: ProposedAddition = { ...(await this.read(existing)), ...patch, updatedAt: new Date() };
    this.store.set(id, updated);
    return this.read(updated);
  }

  async delete(id: string): Promise<void> {
    if (!this.store.delete(id)) throw new ProposedAdditionNotFoundError(id);
  }

  private async read(entry: ProposedAddition): Promise<ProposedAddition> {
    const programGone = entry.programId !== null && !(await this.programExists(entry.programId));
    return programGone || entry.programId === null ? { ...entry, programId: null, day: null } : { ...entry };
  }
}
