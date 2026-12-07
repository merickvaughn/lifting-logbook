import { SavedGroup } from '@lifting-logbook/types';

export interface CreateSavedGroupInput {
  name: string;
  lifts: string[];
}

export interface UpdateSavedGroupPatch {
  name?: string;
  lifts?: string[];
}

/**
 * Per-user store of saved supersets and circuits (#1742). The owning userId is bound to the adapter
 * at construction time (via the repository factory), never passed per call, like the other
 * per-user repositories.
 */
export interface ISavedGroupRepository {
  /** Every saved group of this user, by name. */
  list(): Promise<SavedGroup[]>;

  /** Throws `SavedGroupConflictError` if this user has a saved group of that name. */
  create(input: CreateSavedGroupInput): Promise<SavedGroup>;

  /**
   * Throws `SavedGroupNotFoundError` for an unknown id, and `SavedGroupConflictError` if the new
   * name is taken.
   */
  update(id: string, patch: UpdateSavedGroupPatch): Promise<SavedGroup>;

  /** Removes a saved group. Nothing refers to one. Throws `SavedGroupNotFoundError` for an unknown id. */
  delete(id: string): Promise<void>;
}
