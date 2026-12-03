import { randomUUID } from 'crypto';
import { LiftAlias } from '@lifting-logbook/types';
import { ILiftAliasRepository } from '../../ports/ILiftAliasRepository';
import { LiftAliasNotFoundError } from '../../ports/errors';

export class InMemoryLiftAliasRepository implements ILiftAliasRepository {
  private readonly store = new Map<string, LiftAlias>();

  constructor(private readonly userId: string) {}

  async list(): Promise<LiftAlias[]> {
    return [...this.store.values()].sort((a, b) => a.name.localeCompare(b.name)).map((a) => ({ ...a }));
  }

  async save(aliases: readonly { name: string; liftId: string }[]): Promise<void> {
    for (const { name, liftId } of aliases) {
      const existing = [...this.store.values()].find((a) => a.name === name);
      if (existing) {
        existing.liftId = liftId;
      } else {
        const id = randomUUID();
        this.store.set(id, { id, userId: this.userId, name, liftId, createdAt: new Date() });
      }
    }
  }

  async delete(id: string): Promise<void> {
    if (!this.store.delete(id)) throw new LiftAliasNotFoundError(id);
  }
}
