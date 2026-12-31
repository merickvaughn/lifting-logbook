// Program compliance as web and mobile show it (#3339): one line on the dashboard and the Today
// tab, the full breakdown on History, and a skipped workout's reason. Pure, so both apps read the
// same words.
import {
  COMPLIANCE_WINDOW_DAYS,
  RECURRENCE_CAUSES,
  SKIP_REASON_LABELS,
  isLegitimateSkipReason,
  type RecurrenceCause,
} from '@lifting-logbook/core';
import type { ComplianceResponse, SkipReason } from '@lifting-logbook/types';
import { COMPLIANCE_GOAL_LIMITS } from '@lifting-logbook/types/values';

/** What a recurring legitimate skip reason may point at, as a phrase (requirement-324). */
/** What "(legitimate)" beside a skip reason means, said where the reasons are listed. */
export const LEGITIMATE_REASONS_NOTE =
  'Injury, excessive fatigue and illness are legitimate reasons: they still count as missed, but are shown apart.';

export const RECURRENCE_CAUSE_LABELS: Readonly<Record<RecurrenceCause, string>> = {
  nutrition_and_recovery: 'nutrition and recovery',
  intensity_and_volume: 'training intensity and volume',
};

/** The one-line figure, or null when nothing was due (rule-331). */
export interface ComplianceSummary {
  /** For example "86% of workouts done · goal 90%". */
  text: string;
  meetsGoal: boolean;
  /** Said in words, so the line doesn't rely on colour: "Meets your goal" or "Below your goal". */
  verdict: string;
}

export function complianceSummary(c: ComplianceResponse): ComplianceSummary | null {
  if (c.percent === null) return null;
  const meetsGoal = c.percent >= c.goal;
  return {
    text: `${c.percent}% of workouts done · goal ${c.goal}%`,
    meetsGoal,
    verdict: meetsGoal ? 'Meets your goal' : 'Below your goal',
  };
}

/** One skip reason's row on History. */
export interface ComplianceReasonRow {
  reason: SkipReason | null;
  label: string;
  count: number;
  legitimate: boolean;
  /** For a recurring legitimate reason, what it may point at; null otherwise. */
  note: string | null;
}

/** The full breakdown for History. */
export interface ComplianceDetail {
  summary: ComplianceSummary | null;
  /** The counts behind the figure, over the window. */
  counts: string;
  reasons: ComplianceReasonRow[];
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function complianceDetail(c: ComplianceResponse): ComplianceDetail {
  const window = `the last ${COMPLIANCE_WINDOW_DAYS} days`;
  const counts =
    c.due === 0
      ? `No workouts were due in ${window}.`
      : `${c.done} of ${plural(c.due, 'due workout', 'due workouts')} done in ${window}. ` +
        `${plural(c.missed, 'workout', 'workouts')} missed` +
        (c.legitimateMisses > 0 ? `, ${c.legitimateMisses} of them for injury, excessive fatigue or illness.` : '.');
  const reasons = c.reasons.map((r): ComplianceReasonRow => {
    const label = r.reason ? SKIP_REASON_LABELS[r.reason] : 'No reason given';
    const causes = r.reason && r.recurring ? (RECURRENCE_CAUSES[r.reason] ?? []) : [];
    const note =
      causes.length > 0
        ? `${label} has come up in ${r.macrocycles} macrocycles. This can point at ${causes.map((cause) => RECURRENCE_CAUSE_LABELS[cause]).join(' or ')}.`
        : null;
    return { reason: r.reason, label, count: r.count, legitimate: isLegitimateSkipReason(r.reason), note };
  });
  return { summary: complianceSummary(c), counts, reasons };
}

/**
 * The compliance goal as typed (requirement-321): the whole percent to save, `null` for an empty
 * field (the default applies), or the message to show.
 */
export function parseComplianceGoal(value: string): { goal: number | null } | { error: string } {
  const { MIN, MAX } = COMPLIANCE_GOAL_LIMITS;
  if (value.trim() === '') return { goal: null };
  const goal = Number(value);
  return Number.isInteger(goal) && goal >= MIN && goal <= MAX ? { goal } : { error: `Enter a whole percent from ${MIN} to ${MAX}.` };
}

/** A skipped workout's reason and note in one line, or null when neither was given. */
export function skipReasonText(reasonCode: SkipReason | undefined, note: string | undefined): string | null {
  const label = reasonCode ? SKIP_REASON_LABELS[reasonCode] : undefined;
  if (label && note) return `${label}: ${note}`;
  return label ?? note ?? null;
}
