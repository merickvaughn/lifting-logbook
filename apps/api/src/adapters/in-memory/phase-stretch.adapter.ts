import { randomUUID } from 'crypto';
import { settingPhase } from '@lifting-logbook/core';
import { PhaseStretch } from '@lifting-logbook/types';
import { CreatePhaseStretchInput, IPhaseStretchRepository, UpdatePhaseStretchPatch } from '../../ports/IPhaseStretchRepository';
import { PhaseStretchNotFoundError } from '../../ports/errors';

export class InMemoryPhaseStretchRepository implements IPhaseStretchRepository {
  private readonly store = new Map<string, PhaseStretch>();

  constructor(private readonly userId: string) {}

  /** Nothing to hold: an in-memory store's writes don't interleave within one check-and-write. */
  async lockSetting(): Promise<void> {}

  async list(): Promise<PhaseStretch[]> {
    return [...this.store.values()]
      .sort((a, b) => a.setting.localeCompare(b.setting) || a.startDate.localeCompare(b.startDate))
      .map((s) => ({ ...s }));
  }

  async create(input: CreatePhaseStretchInput, endOpen?: { id: string; endDate: string }): Promise<PhaseStretch> {
    const open = endOpen === undefined ? undefined : this.store.get(endOpen.id);
    if (open !== undefined && endOpen !== undefined) this.store.set(open.id, { ...open, endDate: endOpen.endDate });
    const stretch: PhaseStretch = {
      id: randomUUID(),
      userId: this.userId,
      ...input,
      focusSuggestionDismissed: false,
      createdAt: new Date(),
    };
    this.store.set(stretch.id, stretch);
    return { ...stretch };
  }

  async update(id: string, patch: UpdatePhaseStretchPatch): Promise<PhaseStretch> {
    const existing = this.store.get(id);
    if (!existing) throw new PhaseStretchNotFoundError(id);
    const phase = patch.phase === undefined ? undefined : settingPhase(existing.setting, patch.phase);
    if (patch.phase !== undefined && phase === undefined) {
      throw new Error(`'${patch.phase}' is not a ${existing.setting} phase`);
    }
    const updated: PhaseStretch = {
      ...existing,
      ...phase,
      ...(patch.startDate !== undefined ? { startDate: patch.startDate } : {}),
      ...(patch.endDate !== undefined ? { endDate: patch.endDate } : {}),
      ...(patch.focusSuggestionDismissed !== undefined ? { focusSuggestionDismissed: patch.focusSuggestionDismissed } : {}),
    };
    this.store.set(id, updated);
    return { ...updated };
  }

  async delete(id: string): Promise<void> {
    if (!this.store.delete(id)) throw new PhaseStretchNotFoundError(id);
  }
}
