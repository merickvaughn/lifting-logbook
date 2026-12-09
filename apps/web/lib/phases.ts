import { stretchHolds } from '@lifting-logbook/core';
import type { DietPhase, PhaseStretchResponse, TrainingPhase } from '@lifting-logbook/types';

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

/** A stretch's value as its Settings label. */
export function stretchLabel(stretch: PhaseStretchResponse): string {
  return stretch.setting === 'diet' ? DIET_PHASE_LABELS[stretch.phase] : TRAINING_PHASE_LABELS[stretch.phase];
}

/** A date's phase tag: the text shown, and what a screen reader hears. */
export interface PhaseTagText {
  /** "Cut · Strength". */
  text: string;
  /** "Diet phase Cut, Training phase Strength": the shown text doesn't say which is which. */
  spoken: string;
}

/**
 * The tag for a date (#1564): the diet phase, then the training phase, of the stretches holding
 * `date`, joined with " · ", as in "Cut · Strength". Maintenance is in both settings, so it names
 * its setting ("Diet maintenance"). Null when no stretch holds the date.
 */
export function phaseTag(stretches: readonly PhaseStretchResponse[], date: string): PhaseTagText | null {
  const shown: string[] = [];
  const spoken: string[] = [];
  for (const setting of ['diet', 'training'] as const) {
    const stretch = stretches.find((s) => s.setting === setting && stretchHolds(s, date));
    if (!stretch) continue;
    const label = stretchLabel(stretch);
    shown.push(stretch.phase === 'maintenance' ? `${setting === 'diet' ? 'Diet' : 'Training'} maintenance` : label);
    spoken.push(`${setting === 'diet' ? 'Diet' : 'Training'} phase ${label}`);
  }
  return shown.length > 0 ? { text: shown.join(' · '), spoken: spoken.join(', ') } : null;
}
