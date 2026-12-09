import type { DietPhase, TrainingPhase } from '@lifting-logbook/types';

/** How each diet phase is written on screen (#1562). */
export const DIET_PHASE_LABELS: Record<DietPhase, string> = {
  cut: 'Cut',
  bulk: 'Bulk',
  recomp: 'Recomp',
  maintenance: 'Maintenance',
};

/** How each training phase is written on screen (#1562). Power is plyometric work. */
export const TRAINING_PHASE_LABELS: Record<TrainingPhase, string> = {
  hypertrophy: 'Hypertrophy',
  strength: 'Strength',
  power: 'Power (plyometric)',
  peaking: 'Peaking',
  maintenance: 'Maintenance',
};
