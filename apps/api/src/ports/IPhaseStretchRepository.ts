import { PhaseSetting, PhaseStretch } from '@lifting-logbook/types';

export interface CreatePhaseStretchInput {
  setting: PhaseSetting;
  phase: string;
  startDate: string;
  endDate: string | null;
}

export interface UpdatePhaseStretchPatch {
  phase?: string;
  startDate?: string;
  endDate?: string | null;
}

/**
 * Per-user store of dated diet and training phase stretches (#1562). The owning userId is bound to
 * the adapter at construction time (via the repository factory), never passed per call. Dates are
 * `YYYY-MM-DD`. The store holds what it is given: the API checks overlaps (`planStretch` in core).
 */
export interface IPhaseStretchRepository {
  /** Every stretch of this user, by setting, then start date. */
  list(): Promise<PhaseStretch[]>;

  create(input: CreatePhaseStretchInput): Promise<PhaseStretch>;

  /** Throws `PhaseStretchNotFoundError` for an unknown id. */
  update(id: string, patch: UpdatePhaseStretchPatch): Promise<PhaseStretch>;

  /** Throws `PhaseStretchNotFoundError` for an unknown id. */
  delete(id: string): Promise<void>;
}
