import { planStretch, stretchHolds } from '@lifting-logbook/core';
import type { DietPhase, PhaseSetting, PhaseStretchResponse, TrainingPhase } from '@lifting-logbook/types';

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

/**
 * Each setting's name: the Settings → Phases headings, the calendar's row labels, and what a
 * screen reader hears before a tag's value (#1564).
 */
export const PHASE_SETTING_LABELS: Record<PhaseSetting, string> = { diet: 'Diet phase', training: 'Training phase' };

/**
 * A stretch's value as its Settings label. A value this build doesn't know (an API newer than the
 * web app) is shown as the API sent it, as Settings → Phases does.
 */
export function stretchLabel(stretch: Pick<PhaseStretchResponse, 'setting' | 'phase'>): string {
  const labels: Record<string, string> = stretch.setting === 'diet' ? DIET_PHASE_LABELS : TRAINING_PHASE_LABELS;
  return labels[stretch.phase] ?? stretch.phase;
}

/**
 * The stretch of `setting` a write to `span` would overlap: the earliest, when there are two. Null
 * when nothing is in the way. `changingId` is the stretch being changed, if it isn't a new one.
 */
export function stretchInTheWay(
  stretches: readonly PhaseStretchResponse[],
  setting: PhaseSetting,
  span: Pick<PhaseStretchResponse, 'startDate' | 'endDate'>,
  changingId?: string,
): PhaseStretchResponse | null {
  const earliestFirst = stretches
    .filter((s) => s.setting === setting)
    .sort((a, b) => (a.startDate < b.startDate ? -1 : a.startDate > b.startDate ? 1 : 0));
  const plan = planStretch(earliestFirst, span, changingId);
  return plan.kind === 'overlap' ? plan.with : null;
}

/**
 * The stretch of the same setting that adding `saved` ended (#1562), from the lists read before and after: the answer
 * to the add names only the new one.
 */
export function endedStretch(
  before: readonly PhaseStretchResponse[],
  after: readonly PhaseStretchResponse[],
  saved: Pick<PhaseStretchResponse, 'id' | 'setting'>,
): (PhaseStretchResponse & { endDate: string }) | undefined {
  return after.find((s): s is PhaseStretchResponse & { endDate: string } => {
    const was = before.find((b) => b.id === s.id);
    return s.id !== saved.id && s.setting === saved.setting && s.endDate !== null && was !== undefined && was.endDate !== s.endDate;
  });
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
    const settingName = PHASE_SETTING_LABELS[setting];
    // "Diet phase" → "Diet maintenance".
    shown.push(stretch.phase === 'maintenance' ? settingName.replace(/ phase$/, ' maintenance') : label);
    spoken.push(`${settingName} ${label}`);
  }
  return shown.length > 0 ? { text: shown.join(' · '), spoken: spoken.join(', ') } : null;
}
