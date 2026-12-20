import { DietPhase, PhaseSetting, PhaseStretch, SettingPhase, TrainingPhase } from '@lifting-logbook/types';

export type CreatePhaseStretchInput = SettingPhase & {
  startDate: string;
  endDate: string | null;
};

export interface UpdatePhaseStretchPatch {
  /** Checked against the stretch's own setting by the caller. */
  phase?: DietPhase | TrainingPhase;
  startDate?: string;
  endDate?: string | null;
  focusSuggestionDismissed?: boolean;
}

/**
 * Per-user store of dated diet and training phase stretches (#1562). The owning userId is bound to
 * the adapter at construction time (via the repository factory), never passed per call. Dates are
 * `YYYY-MM-DD`. The store holds what it is given: the API checks overlaps (`planStretch` in core).
 */
export interface IPhaseStretchRepository {
  /**
   * Holds this user's writes to one setting's stretches until the request's transaction ends, so
   * two concurrent writes can't both pass the overlap check and store overlapping stretches.
   * Call it before reading the stretches a write is checked against.
   */
  lockSetting(setting: PhaseSetting): Promise<void>;

  /** Every stretch of this user, by setting, then start date. */
  list(): Promise<PhaseStretch[]>;

  /**
   * Adds a stretch, first setting `endOpen`'s stretch to end on its date when given. Both writes
   * land or neither does.
   */
  create(input: CreatePhaseStretchInput, endOpen?: { id: string; endDate: string }): Promise<PhaseStretch>;

  /** Throws `PhaseStretchNotFoundError` for an unknown id. */
  update(id: string, patch: UpdatePhaseStretchPatch): Promise<PhaseStretch>;

  /** Throws `PhaseStretchNotFoundError` for an unknown id. */
  delete(id: string): Promise<void>;
}
