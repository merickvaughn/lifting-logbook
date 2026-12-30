import { planStretch, rangeLabel, stretchHolds } from '@lifting-logbook/core';
import type { DietPhase, FocusBlock, PhaseSetting, PhaseStretchResponse, TrainingPhase } from '@lifting-logbook/types';
import { PHASE_SUGGESTION_DAYS_LIMITS } from '@lifting-logbook/types/values';
import { formatDay, isIsoDay } from './days';

// The days the editor writes and checks, for Supplements' history too (moved from apps/web for #3166).
export { formatDay, isIsoDay };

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

// Settings → Phases' editor (#1563), shared by the web page and the mobile screen (#3166).

/** The setting as a lower-case noun: "diet phase", "training phase". */
export function phaseNoun(setting: PhaseSetting): string {
  return PHASE_SETTING_LABELS[setting].toLowerCase();
}

/** Newest first, as Settings → Phases lists them. */
export function newestFirst<S extends Pick<PhaseStretchResponse, 'startDate'>>(list: readonly S[]): S[] {
  return [...list].sort((a, b) => (a.startDate < b.startDate ? 1 : a.startDate > b.startDate ? -1 : 0));
}

/** "Nov 18, 2026 onward" for an open stretch, else "Nov 18, 2026 to Dec 1, 2026". */
export function stretchSpan(s: Pick<PhaseStretchResponse, 'startDate' | 'endDate'>): string {
  return s.endDate === null ? `${formatDay(s.startDate)} onward` : `${formatDay(s.startDate)} to ${formatDay(s.endDate)}`;
}

/** The stretch being written: a new one, or an existing one by id. Dates are `YYYY-MM-DD` or ''. */
export interface PhaseDraft {
  id: string | null;
  phase: string;
  startDate: string;
  endDate: string;
}

/** The draft's fields, to say which one a problem is in. */
export type PhaseField = 'phase' | 'start' | 'end';

/** What to fix in `draft` and where, or nothing. Overlap is left to the API. */
export function phaseDraftProblem(draft: PhaseDraft, setting: PhaseSetting): { message: string; field: PhaseField } | undefined {
  if (draft.phase === '') return { message: `Choose a ${phaseNoun(setting)}.`, field: 'phase' };
  if (!isIsoDay(draft.startDate)) return { message: 'Enter the date it started.', field: 'start' };
  if (draft.endDate !== '' && !isIsoDay(draft.endDate)) return { message: 'Enter a whole end date, or leave it blank.', field: 'end' };
  if (draft.endDate !== '' && draft.endDate < draft.startDate) return { message: 'The end date can’t be before the start date.', field: 'end' };
  return undefined;
}

/** The hint under a new stretch's form: how an add ends an open stretch (#1562). */
export function addPhaseHint(setting: PhaseSetting): string {
  const noun = phaseNoun(setting);
  return `If a ${noun} with no end date started earlier, this one ends it the day before. Any other overlap isn’t allowed.`;
}

/**
 * The message for a save the API refused as an overlap: the stretch in the way as the list writes it
 * when a fresh list names one, else the API's own message.
 */
export function overlapMessage(inTheWay: PhaseStretchResponse | null, conflictMessage: string): string {
  const apiMessage = /[.!?]$/.test(conflictMessage) ? conflictMessage : `${conflictMessage}.`;
  const what = inTheWay ? `This overlaps ${stretchLabel(inTheWay)}, ${stretchSpan(inTheWay)}.` : apiMessage;
  return `${what} Change the dates, or edit that one first.`;
}

/**
 * What a save did. `ended` is the open stretch an add ended, read from the list after the save;
 * `listUnread` says an add couldn't read the list back, so it can't say whether it ended one.
 */
export function savedPhaseStatus(
  saved: PhaseStretchResponse,
  { ended, listUnread = false }: { ended?: PhaseStretchResponse & { endDate: string }; listUnread?: boolean } = {},
): string {
  const done = `Saved ${stretchLabel(saved)}, ${stretchSpan(saved)}.`;
  if (ended) return `${done} ${stretchLabel(ended)} now ends ${formatDay(ended.endDate)}.`;
  return listUnread ? `${done} Reload to see any phase it ended.` : done;
}

/** What a delete did. */
export function deletedPhaseStatus(stretch: PhaseStretchResponse): string {
  return `Deleted ${stretchLabel(stretch)}, ${stretchSpan(stretch)}.`;
}

/** A status line, and the focus block it names, to link to. */
export interface PhaseStatus {
  text: string;
  block: { id: string; text: string } | null;
}

/**
 * `done`, plus the focus blocks a changed, ended or deleted phase leaves planned (#2478), which only
 * the lifter removes. They are all for the one quality the phase worked on.
 */
export function withLeftoverBlocks(done: string, left: readonly FocusBlock[]): PhaseStatus {
  const [first] = left;
  if (!first) return { text: done, block: null };
  const ranges = left.map(rangeLabel);
  return {
    text:
      left.length === 1 ?
        `${done} Your ${first.area} focus block, ${ranges[0]}, is still planned.`
      : `${done} Your ${first.area} focus blocks, ${ranges.join(' and ')}, are still planned.`,
    block: { id: first.id, text: left.length === 1 ? 'See it on Focus work' : 'See them on Focus work' },
  };
}

/** What Start focus block did. */
export function addedFocusBlockStatus(created: FocusBlock): PhaseStatus {
  return { text: `Added the ${created.area} focus block, ${rangeLabel(created)}.`, block: { id: created.id, text: 'See it on Focus work' } };
}

/**
 * The focus-block suggestion lead time as typed: the whole number of days to save, `null` for an
 * empty field (the default applies), or the message to show.
 */
export function parseSuggestionDays(value: string): { days: number | null } | { error: string } {
  const { MIN, MAX } = PHASE_SUGGESTION_DAYS_LIMITS;
  if (value.trim() === '') return { days: null };
  const days = Number(value);
  return Number.isInteger(days) && days >= MIN && days <= MAX ? { days } : { error: `Enter a whole number of days from ${MIN} to ${MAX}.` };
}
