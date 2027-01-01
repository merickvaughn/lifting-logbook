// Program compliance (#3339): the share of the workouts due in a rolling quarter that were done,
// and the skip reasons behind the misses. The API, web and mobile all read it from here, so they
// can't disagree. The decisions behind it are in docs/proposals/2026-12-30-program-compliance-tracking.md.

import type { SkipReason } from '@lifting-logbook/types';
import { SKIP_REASONS } from '@lifting-logbook/types/values';

import { addDaysUTC, parseIsoDate, toIsoDate } from '../utils/dates';

/** Each skip reason as the lifter reads it. */
export const SKIP_REASON_LABELS: Readonly<Record<SkipReason, string>> = {
  injury: 'Injury',
  excessive_fatigue: 'Excessive fatigue',
  illness: 'Illness',
  travel: 'Travel',
  schedule_conflict: 'Schedule conflict',
  other: 'Other',
};

/** The reasons that excuse a miss, though it still counts as missed (rule-332). */
export const LEGITIMATE_SKIP_REASONS: ReadonlySet<SkipReason> = new Set<SkipReason>(['injury', 'excessive_fatigue', 'illness']);

/** Rule-332: a skip is legitimate when its reason is Injury, Excessive fatigue or Illness. */
export function isLegitimateSkipReason(reason: SkipReason | null | undefined): boolean {
  return reason != null && LEGITIMATE_SKIP_REASONS.has(reason);
}

/** The days compliance looks back over, today included: a quarter of a year (rule-331). */
export const COMPLIANCE_WINDOW_DAYS = 91;

/** One workout of any of the lifter's macrocycles, as compliance needs it. */
export interface ComplianceWorkout {
  /** The day the workout falls on: its reschedule override, else its scheduled date (YYYY-MM-DD). */
  date: string;
  /** It has sets logged, completed or partly. */
  logged: boolean;
  skipped: boolean;
  /** The skip's reason; null or absent for a skip saved before the list, or one not skipped. */
  skipReason?: SkipReason | null;
}

export interface Compliance<W extends ComplianceWorkout = ComplianceWorkout> {
  /** The first day of the window (YYYY-MM-DD). */
  windowStart: string;
  /** The last day of the window: today. */
  windowEnd: string;
  due: number;
  done: number;
  /** `due - done`: skipped or not. */
  missed: number;
  /** Missed workouts skipped for a legitimate reason, counted apart (rule-332). */
  legitimateMisses: number;
  /** `done / due` as a whole percent; null with nothing due. */
  percent: number | null;
  /** The missed workouts themselves, newest first, so History can name them (#3492). */
  missedWorkouts: W[];
}

/** The first day of the window ending on `today` (YYYY-MM-DD). */
export function complianceWindowStart(today: string): string {
  return toIsoDate(addDaysUTC(parseIsoDate(today), -(COMPLIANCE_WINDOW_DAYS - 1)));
}

/**
 * Rule-331. A workout is due when its day falls in the window before today, or is today and it has
 * sets logged; an upcoming one never counts. A due workout with sets logged is done, and every
 * other due workout is missed. `today` is the lifter's calendar day.
 */
export function computeCompliance<W extends ComplianceWorkout>(workouts: readonly W[], today: string): Compliance<W> {
  const windowStart = complianceWindowStart(today);
  let due = 0;
  let done = 0;
  let legitimateMisses = 0;
  const missedWorkouts: W[] = [];
  for (const w of workouts) {
    if (w.date < windowStart || w.date > today) continue;
    if (w.date === today && !w.logged) continue;
    due++;
    if (w.logged) done++;
    else {
      missedWorkouts.push(w);
      if (w.skipped && isLegitimateSkipReason(w.skipReason)) legitimateMisses++;
    }
  }
  // Newest first; a stable sort keeps same-day workouts in the order given.
  missedWorkouts.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  return {
    windowStart,
    windowEnd: today,
    due,
    done,
    missed: due - done,
    legitimateMisses,
    percent: due > 0 ? Math.round((done / due) * 100) : null,
    missedWorkouts,
  };
}

/** One skipped workout, for counting reasons across programs. */
export interface ComplianceSkip {
  /** Names the macrocycle the skip is in, unique across programs (such as its id). */
  macrocycleKey: string;
  reason: SkipReason | null;
}

export interface SkipReasonCount {
  /** Null for skips saved with no reason. */
  reason: SkipReason | null;
  /** Skips with this reason. */
  count: number;
  /** Different macrocycles those skips fall in. */
  macrocycles: number;
  /** A legitimate reason in two or more macrocycles (rule-333). */
  recurring: boolean;
}

/**
 * Each reason's skips, in `SKIP_REASONS` order with no-reason skips last, leaving out
 * reasons with none. Rule-333: a legitimate reason recurs when its skips fall in two or more
 * macrocycles, of any program.
 */
export function skipReasonCounts(skips: readonly ComplianceSkip[]): SkipReasonCount[] {
  const byReason = new Map<SkipReason | null, { count: number; macrocycles: Set<string> }>();
  for (const { macrocycleKey, reason } of skips) {
    const entry = byReason.get(reason) ?? { count: 0, macrocycles: new Set<string>() };
    entry.count++;
    entry.macrocycles.add(macrocycleKey);
    byReason.set(reason, entry);
  }
  const order: (SkipReason | null)[] = [...SKIP_REASONS, null];
  return order.flatMap((reason) => {
    const entry = byReason.get(reason);
    if (!entry) return [];
    const macrocycles = entry.macrocycles.size;
    return [{ reason, count: entry.count, macrocycles, recurring: isLegitimateSkipReason(reason) && macrocycles >= 2 }];
  });
}

/** What a recurring legitimate reason may point at (requirement-324). */
export type RecurrenceCause = 'nutrition_and_recovery' | 'intensity_and_volume';

/** Excessive fatigue and Illness point at nutrition and recovery; Injury and Excessive fatigue at intensity and volume. */
export const RECURRENCE_CAUSES: Readonly<Partial<Record<SkipReason, readonly RecurrenceCause[]>>> = {
  injury: ['intensity_and_volume'],
  excessive_fatigue: ['nutrition_and_recovery', 'intensity_and_volume'],
  illness: ['nutrition_and_recovery'],
};
