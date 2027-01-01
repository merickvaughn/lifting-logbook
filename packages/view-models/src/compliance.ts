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
import type { ComplianceMissedWorkoutResponse, ComplianceResponse, SkipReason } from '@lifting-logbook/types';
import { COMPLIANCE_GOAL_LIMITS } from '@lifting-logbook/types/values';
import { shortDate } from './focusSetup';
import { PROGRAMS } from './programs';
import { isCustomProgramId } from './userPrograms';

/** What "(legitimate)" beside a skip reason means, said where the reasons are listed. */
export const LEGITIMATE_REASONS_NOTE =
  'Injury, excessive fatigue and illness are legitimate reasons. Workouts skipped for them still count as missed.';

/** What a recurring legitimate skip reason may point at, as a phrase (requirement-324). */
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

/** One missed workout on History (#3492, requirement-353). */
export interface ComplianceMissedRow {
  key: string;
  /** "Mon, Dec 28". */
  date: string;
  /** "5/3/1 · macrocycle 2, workout 4". */
  workout: string;
  /** "Skipped: Travel", "Skipped, with no reason given" or "Not logged". */
  status: string;
  /** Where it opens: set only for the active program's current macrocycle, the one the workout pages show. */
  opens: { macrocycleNum: number; workoutNum: number } | null;
}

/** The full breakdown for History. */
export interface ComplianceDetail {
  summary: ComplianceSummary | null;
  /** The counts behind the figure, over the window. */
  counts: string;
  reasons: ComplianceReasonRow[];
  /** The missed workouts, newest first. */
  missed: ComplianceMissedRow[];
  /** Why some missed workouts can't be opened, when some can't; null otherwise. */
  missedNote: string | null;
}

/** Said under the missed workouts when some of them have no link (#3509 usability test). */
export const MISSED_UNLINKED_NOTE = 'Only your current macrocycle’s workouts can be opened.';

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function missedRow(
  w: ComplianceMissedWorkoutResponse,
  programs: readonly { id: string; name: string }[],
  thisYear: string,
): ComplianceMissedRow {
  // A custom program missing from the list is one History couldn't read (userPrograms leaves them
  // out then, #3233); the API leaves out a deleted one's workouts, so it isn't called deleted.
  const program =
    programs.find((p) => p.id === w.program)?.name ??
    (isCustomProgramId(w.program) ? 'A custom program' : (PROGRAMS.find((p) => p.id === w.program)?.name ?? w.program));
  const status = !w.skipped ? 'Not logged' : w.skipReason ? `Skipped: ${SKIP_REASON_LABELS[w.skipReason]}` : 'Skipped, with no reason given';
  return {
    key: `${w.program}:${w.macrocycleNum}:${w.workoutNum}`,
    // With the year when it isn't this one, as a quarter can reach into the last (#3509 usability test).
    date: w.date.startsWith(thisYear) ? shortDate(w.date) : `${shortDate(w.date)}, ${w.date.slice(0, 4)}`,
    workout: `${program} · macrocycle ${w.macrocycleNum}, workout ${w.workoutNum}`,
    status,
    opens: w.current ? { macrocycleNum: w.macrocycleNum, workoutNum: w.workoutNum } : null,
  };
}

/**
 * History's breakdown. `programs`, History's own list, names the missed workouts' programs; a
 * built-in one missing from it takes its catalog name.
 */
export function complianceDetail(c: ComplianceResponse, programs: readonly { id: string; name: string }[]): ComplianceDetail {
  // The window covers every program, which a lifter looking at one program's progress doesn't expect (#3492).
  const window = `the last ${COMPLIANCE_WINDOW_DAYS} days, in all your programs`;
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
  const missed = (c.missedWorkouts ?? []).map((w) => missedRow(w, programs, c.windowEnd.slice(0, 4)));
  const missedNote = missed.some((m) => m.opens === null) ? MISSED_UNLINKED_NOTE : null;
  return { summary: complianceSummary(c), counts, reasons, missed, missedNote };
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
