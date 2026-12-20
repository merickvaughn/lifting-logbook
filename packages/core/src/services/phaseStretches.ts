import type { SettingPhase } from '@lifting-logbook/types';
import { DIET_PHASES, TRAINING_PHASES } from '@lifting-logbook/types/values';
import { addDaysUTC, parseIsoDate, toIsoDate } from '../utils/dates';

/**
 * Dated stretches of a diet or training phase (#1560): the rules the API holds every write to.
 * Dates are calendar dates, `YYYY-MM-DD`, which compare in order as strings. A stretch holds its
 * start and its end; an open stretch (no end) runs on with no end date.
 * See docs/proposals/2026-12-03-diet-and-training-phases.md.
 */

/** A stretch's dates, as the rules read them. */
export interface StretchSpan {
  id: string;
  startDate: string;
  endDate: string | null;
}

/** The calendar date before `date`. */
export function dayBefore(date: string): string {
  return toIsoDate(addDaysUTC(parseIsoDate(date), -1));
}

/** Whether the stretch holds `date`. */
export function stretchHolds(stretch: Omit<StretchSpan, 'id'>, date: string): boolean {
  return stretch.startDate <= date && (stretch.endDate === null || date <= stretch.endDate);
}

function overlaps(a: Omit<StretchSpan, 'id'>, b: Omit<StretchSpan, 'id'>): boolean {
  return (
    (b.endDate === null || a.startDate <= b.endDate) && (a.endDate === null || b.startDate <= a.endDate)
  );
}

/**
 * The setting and phase as one checked value, or undefined when `phase` is not a phase of
 * `setting` (`strength` is not a diet phase) or `setting` is neither.
 */
export function settingPhase(setting: string, phase: string): SettingPhase | undefined {
  if (setting === 'diet') {
    const found = DIET_PHASES.find((p) => p === phase);
    return found === undefined ? undefined : { setting, phase: found };
  }
  if (setting === 'training') {
    const found = TRAINING_PHASES.find((p) => p === phase);
    return found === undefined ? undefined : { setting, phase: found };
  }
  return undefined;
}

/** What a write to one setting's stretches does, or why it is refused. */
export type StretchPlan<T extends StretchSpan = StretchSpan> =
  | { kind: 'ok'; endOpen?: { id: string; endDate: string } }
  | { kind: 'end-before-start' }
  | { kind: 'overlap'; with: T };

/**
 * Checks a new or changed stretch against the other stretches of its setting.
 *
 * - The end, when given, may not come before the start.
 * - Stretches of one setting never share a date. Gaps between them are allowed.
 * - A new stretch (no `changingId`) that starts after an open stretch's start ends that stretch
 *   the day before it (`endOpen`), so moving from a cut to a bulk is one step. A change to an
 *   existing stretch ends nothing; it is refused if it would overlap.
 *
 * The web app's Playwright mock API (`apps/web/e2e/mock-api.mjs`, `/phases`) copies these rules,
 * since it imports nothing; change it with them.
 */
export function planStretch<T extends StretchSpan>(
  existing: readonly T[],
  candidate: Omit<StretchSpan, 'id'>,
  changingId?: string,
): StretchPlan<T> {
  if (candidate.endDate !== null && candidate.endDate < candidate.startDate) return { kind: 'end-before-start' };
  const others = existing.filter((s) => s.id !== changingId);
  const open =
    changingId === undefined
      ? others.find((s) => s.endDate === null && s.startDate < candidate.startDate)
      : undefined;
  const endOpen = open === undefined ? undefined : { id: open.id, endDate: dayBefore(candidate.startDate) };
  const clash = others.find((s) => {
    const span = s.id === endOpen?.id ? { ...s, endDate: endOpen.endDate } : s;
    return overlaps(span, candidate);
  });
  if (clash !== undefined) return { kind: 'overlap', with: clash };
  return endOpen === undefined ? { kind: 'ok' } : { kind: 'ok', endOpen };
}
