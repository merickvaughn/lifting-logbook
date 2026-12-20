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

  async create(input: CreateCustomLiftInput): Promise<CustomLift> {
    // A name an archived lift holds is that lift coming back, with its id (#1137); any other
    // holder of the name is a live lift, which conflicts.
    const archived = this.archivedNamed(input.name);
    if (!archived && this.nameTaken(input.name)) {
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
      // A deleted lift keeps its name (#1137), so say so rather than report a lift no list shows (#1293).
      throw new CustomLiftConflictError(patch.name, { archived: this.archivedNamed(patch.name) !== undefined });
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

  private archivedNamed(name: string): CustomLift | undefined {
    return Array.from(this.store.values()).find((l) => l.name === name && l.archivedAt);
  }

  private nameTaken(name: string, exceptId?: string): boolean {
    for (const lift of this.store.values()) {
      if (lift.name === name && lift.id !== exceptId) return true;
    }
    return false;
  }
}
