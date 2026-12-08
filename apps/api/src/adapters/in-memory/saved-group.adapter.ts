import { randomUUID } from 'crypto';
import { SavedGroup } from '@lifting-logbook/types';
import { CreateSavedGroupInput, ISavedGroupRepository, UpdateSavedGroupPatch } from '../../ports/ISavedGroupRepository';
import { SavedGroupConflictError, SavedGroupNotFoundError } from '../../ports/errors';

export class InMemorySavedGroupRepository implements ISavedGroupRepository {
  private readonly store = new Map<string, SavedGroup>();

  constructor(private readonly userId: string) {}

  async list(): Promise<SavedGroup[]> {
    return [...this.store.values()].sort((a, b) => a.name.localeCompare(b.name)).map(copy);
  }

  async create(input: CreateSavedGroupInput): Promise<SavedGroup> {
    this.assertNameFree(input.name);
    const group: SavedGroup = {
      id: randomUUID(),
      userId: this.userId,
      name: input.name,
      lifts: [...input.lifts],
      createdAt: new Date(),
    };
    this.store.set(group.id, group);
    return copy(group);
  }

  async update(id: string, patch: UpdateSavedGroupPatch): Promise<SavedGroup> {
    const existing = this.store.get(id);
    if (!existing) throw new SavedGroupNotFoundError(id);
    if (patch.name !== undefined) this.assertNameFree(patch.name, id);
    const updated: SavedGroup = {
      ...existing,
      ...(patch.name !== undefined ? { name: patch.name } : {}),
      ...(patch.lifts !== undefined ? { lifts: [...patch.lifts] } : {}),
    };
    this.store.set(id, updated);
    return copy(updated);
  }

  async delete(id: string): Promise<void> {
    if (!this.store.delete(id)) throw new SavedGroupNotFoundError(id);
  }

  private assertNameFree(name: string, exceptId?: string): void {
    const taken = [...this.store.values()].some((g) => g.name === name && g.id !== exceptId);
    if (taken) throw new SavedGroupConflictError(name);
  }
}

function copy(group: SavedGroup): SavedGroup {
  return { ...group, lifts: [...group.lifts] };
}
