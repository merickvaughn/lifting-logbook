import { randomUUID } from 'crypto';
import { CustomLift } from '@lifting-logbook/types';
import {
  CreateCustomLiftInput,
  ICustomLiftRepository,
  UpdateCustomLiftPatch,
} from '../../ports/ICustomLiftRepository';
import { CustomLiftConflictError, CustomLiftNotFoundError } from '../../ports/errors';

export class InMemoryCustomLiftRepository implements ICustomLiftRepository {
  // Keyed by uuid id (the REST key), not name — names are mutable.
  private readonly store = new Map<string, CustomLift>();

  constructor(private readonly userId: string) {}

  async list(options?: { includeArchived?: boolean }): Promise<CustomLift[]> {
    return Array.from(this.store.values())
      .filter((l) => options?.includeArchived || !l.archivedAt)
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  async get(id: string): Promise<CustomLift | undefined> {
    return this.store.get(id);
  }

  async create(input: CreateCustomLiftInput): Promise<CustomLift> {
    const archived = Array.from(this.store.values()).find((l) => l.name === input.name && l.archivedAt);
    if (this.nameTaken(input.name) && !archived) {
      throw new CustomLiftConflictError(input.name);
    }
    const lift: CustomLift = {
      id: archived?.id ?? randomUUID(),
      userId: this.userId,
      name: input.name,
      classification: input.classification,
      movementProfile: input.movementProfile ?? { patterns: [], jointActions: [], complexity: 'simple' },
      isBodyweightComponent: input.isBodyweightComponent ?? false,
      isCustom: true,
      createdAt: archived?.createdAt ?? new Date(),
    };
    this.store.set(lift.id, lift);
    return lift;
  }

  async update(id: string, patch: UpdateCustomLiftPatch): Promise<CustomLift> {
    const existing = this.store.get(id);
    if (!existing || existing.archivedAt) {
      throw new CustomLiftNotFoundError(id);
    }
    if (patch.name !== undefined && this.nameTaken(patch.name, id)) {
      throw new CustomLiftConflictError(patch.name);
    }
    const updated: CustomLift = {
      ...existing,
      ...(patch.name !== undefined ? { name: patch.name } : {}),
      ...(patch.classification !== undefined ? { classification: patch.classification } : {}),
      ...(patch.movementProfile !== undefined ? { movementProfile: patch.movementProfile } : {}),
      ...(patch.isBodyweightComponent !== undefined
        ? { isBodyweightComponent: patch.isBodyweightComponent }
        : {}),
    };
    this.store.set(id, updated);
    return updated;
  }

  async delete(id: string): Promise<void> {
    const existing = this.store.get(id);
    if (!existing || existing.archivedAt) {
      throw new CustomLiftNotFoundError(id);
    }
    this.store.set(id, { ...existing, archivedAt: new Date() });
  }

  private nameTaken(name: string, exceptId?: string): boolean {
    for (const lift of this.store.values()) {
      if (lift.name === name && lift.id !== exceptId) return true;
    }
    return false;
  }
}
