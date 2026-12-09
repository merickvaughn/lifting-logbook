import { randomUUID } from 'crypto';
import { PhaseStretch } from '@lifting-logbook/types';
import { CreatePhaseStretchInput, IPhaseStretchRepository, UpdatePhaseStretchPatch } from '../../ports/IPhaseStretchRepository';
import { PhaseStretchNotFoundError } from '../../ports/errors';

export class InMemoryPhaseStretchRepository implements IPhaseStretchRepository {
  private readonly store = new Map<string, PhaseStretch>();

  constructor(private readonly userId: string) {}

  async list(): Promise<PhaseStretch[]> {
    return [...this.store.values()]
      .sort((a, b) => a.setting.localeCompare(b.setting) || a.startDate.localeCompare(b.startDate))
      .map((s) => ({ ...s }));
  }

  async create(input: CreatePhaseStretchInput): Promise<PhaseStretch> {
    const stretch: PhaseStretch = { id: randomUUID(), userId: this.userId, ...input, createdAt: new Date() };
    this.store.set(stretch.id, stretch);
    return { ...stretch };
  }

  async update(id: string, patch: UpdatePhaseStretchPatch): Promise<PhaseStretch> {
    const existing = this.store.get(id);
    if (!existing) throw new PhaseStretchNotFoundError(id);
    const updated: PhaseStretch = {
      ...existing,
      ...(patch.phase !== undefined ? { phase: patch.phase } : {}),
      ...(patch.startDate !== undefined ? { startDate: patch.startDate } : {}),
      ...(patch.endDate !== undefined ? { endDate: patch.endDate } : {}),
    };
    this.store.set(id, updated);
    return { ...updated };
  }

  async delete(id: string): Promise<void> {
    if (!this.store.delete(id)) throw new PhaseStretchNotFoundError(id);
  }
}
