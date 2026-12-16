// ---------------------------------------------------------------------------
// Diet and training phases (#1560)
// See docs/proposals/2026-12-03-diet-and-training-phases.md.
// ---------------------------------------------------------------------------

/** What the lifter's diet is for, over a stretch of dates. */
export type DietPhase = 'cut' | 'bulk' | 'recomp' | 'maintenance';

/** What the lifter's training is for, over a stretch of dates. Not a program's weeks. */
export type TrainingPhase = 'hypertrophy' | 'strength' | 'power' | 'peaking' | 'maintenance';

/** The two settings a lifter keeps a phase in. Each is read on its own. */
export type PhaseSetting = 'diet' | 'training';

export const DIET_PHASES: readonly DietPhase[] = ['cut', 'bulk', 'recomp', 'maintenance'];

export const TRAINING_PHASES: readonly TrainingPhase[] = [
  'hypertrophy',
  'strength',
  'power',
  'peaking',
  'maintenance',
];

/** The phases each setting accepts. `maintenance` is in both, so it is checked against its setting. */
export const PHASES_BY_SETTING: { diet: readonly DietPhase[]; training: readonly TrainingPhase[] } = {
  diet: DIET_PHASES,
  training: TRAINING_PHASES,
};

/** Every phase name once, for a request's first check before it is read against its setting. */
export const ALL_PHASES: readonly string[] = [...new Set<string>([...DIET_PHASES, ...TRAINING_PHASES])];

/** A setting and a phase of that setting: a diet phase is never stored under training. */
export type SettingPhase = { setting: 'diet'; phase: DietPhase } | { setting: 'training'; phase: TrainingPhase };

/**
 * A dated stretch of one phase. It belongs to the lifter, not to a program. Dates are calendar
 * dates (`YYYY-MM-DD`), the start and the end both inside the stretch. An open stretch has no end.
 */
export type PhaseStretch = SettingPhase & {
  id: string;
  userId: string;
  startDate: string;
  endDate: string | null;
  /** The lifter turned down the focus block this phase suggests (#2478). */
  focusSuggestionDismissed: boolean;
  createdAt: Date;
};

/** A stretch as the API returns it. `userId` is left out. */
export type PhaseStretchResponse = SettingPhase & {
  id: string;
  startDate: string;
  endDate: string | null;
  /** The lifter turned down the focus block this phase suggests (#2478). */
  focusSuggestionDismissed: boolean;
  createdAt: string; // ISO 8601 date string
};

/** Request body for POST /phases. A date is `YYYY-MM-DD`; no `endDate` leaves the stretch open. */
export interface CreatePhaseStretchRequest {
  setting: PhaseSetting;
  phase: string;
  startDate: string;
  endDate?: string | null;
}

/**
 * Request body for PATCH /phases/:id. The setting can't change. `endDate: null` reopens it. A
 * change to another phase clears `focusSuggestionDismissed`, unless the request sets it.
 */
export interface UpdatePhaseStretchRequest {
  /**
   * Change the stretch only while it still holds this phase, else a 409 `phase-stretch-changed`: a
   * dismissal from an out-of-date page must not turn down another phase's suggestion (#2478).
   */
  ifPhase?: string;
  phase?: string;
  startDate?: string;
  endDate?: string | null;
  focusSuggestionDismissed?: boolean;
}

/** Response for GET /phases/on/:date: the stretch of each setting that holds the date, if any. */
export interface PhasesOnDateResponse {
  date: string;
  diet: PhaseStretchResponse | null;
  training: PhaseStretchResponse | null;
}
